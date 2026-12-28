import { call, esc, mediaKind, fmtDate } from './api.js?v=202612281720';
import { toast, modal, loadMedia, audioPlayer, lightbox, showHide, rankOf } from './ui.js?v=202612281720';

const app = document.getElementById('app');
const PW_KEY = 'xmasquiz.admin';

const state = {
  password: sessionStorage.getItem(PW_KEY) || '',
  data: null,
  tab: 'overview',
};

start();

async function start() {
  if (!state.password) return renderLogin();
  try {
    await load();
  } catch (err) {
    sessionStorage.removeItem(PW_KEY);
    state.password = '';
    renderLogin(err.message);
  }
}

async function load() {
  state.data = await call('adminData', { password: state.password });
  render();
}

function renderLogin(error = '') {
  app.innerHTML = `
    <section class="hero"><div class="brand-mark" style="margin:0 auto 18px;width:54px;height:54px;font-size:28px;border-radius:16px">🎅</div>
      <h1 class="display">Quiz<em>master</em></h1>
      <p class="muted">Mark answers, watch the scores and reveal results.</p></section>
    <form class="card login-card" id="login">
      <div class="field"><label for="pw">Admin password</label><div class="pw-wrap"><input type="password" id="pw" autocomplete="current-password" required><button type="button" class="pw-toggle" aria-controls="pw" aria-pressed="false">Show</button></div></div>
      <button class="btn primary block" style="margin-top:20px">Open dashboard</button>
      ${error ? `<div class="error">${esc(error)}</div>` : ''}
    </form>`;
  const form = document.getElementById('login');
  showHide(form);
  form.pw.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    state.password = form.pw.value;
    form.querySelector('button').innerHTML = '<span class="spinner"></span> Opening…';
    try {
      await load();
      sessionStorage.setItem(PW_KEY, state.password);
    } catch (err) {
      state.password = '';
      renderLogin(err.message);
    }
  });
}

/* ------------------------------------------------------------------ */

function answersFor(qid) {
  return state.data.answers.filter((a) => a.qid === qid);
}

function pending() {
  return state.data.answers.filter((a) => a.status === 'pending');
}

function render() {
  const d = state.data;
  const pend = pending().length;
  const stateLabel = { open: ['green', 'Open'], closed: ['red', 'Closed'], notOpen: ['blue', 'Not open yet'] }[d.state];
  app.innerHTML = `
    <header class="topbar">
      <div class="brand"><div class="brand-mark">🎅</div><span class="display" style="font-size:1.05rem">${esc(d.settings.title)}</span></div>
      <span class="badge ${stateLabel[0]}">${stateLabel[1]}</span>
      <div class="spacer"></div>
      <button class="btn ghost sm" id="refresh">↻ Refresh</button>
      <button class="btn ghost sm" id="csv">⬇ CSV</button>
      <button class="btn ghost sm" id="logout">Sign out</button>
    </header>
    <nav class="tabs">
      ${[['overview', 'Overview'], ['marking', 'Marking'], ['answers', 'All answers'], ['teams', 'Teams']].map(([k, l]) =>
        `<button data-tab="${k}" class="${state.tab === k ? 'active' : ''}">${l}${k === 'marking' && pend ? `<span class="count">${pend}</span>` : ''}</button>`).join('')}
    </nav>
    <div id="tab"></div>`;
  app.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { state.tab = b.dataset.tab; render(); }));
  document.getElementById('refresh').onclick = async (e) => {
    e.target.disabled = true;
    try { await load(); toast('Up to date'); } catch (err) { toast(err.message); e.target.disabled = false; }
  };
  document.getElementById('logout').onclick = () => { sessionStorage.removeItem(PW_KEY); state.password = ''; renderLogin(); };
  document.getElementById('csv').onclick = exportCsv;
  ({ overview, marking, answers: allAnswers, teams })[state.tab]();
}

/* ---------------- Overview ---------------- */

function overview() {
  const d = state.data;
  const submitted = d.teams.filter((t) => t.finishedAt).length;
  const el = document.getElementById('tab');
  el.innerHTML = `
    <div class="stats">
      <div class="stat"><div class="v">${d.teams.length}</div><div class="l">Teams</div></div>
      <div class="stat"><div class="v">${submitted}</div><div class="l">Submitted</div></div>
      <div class="stat"><div class="v">${d.questions.length}</div><div class="l">Questions</div></div>
      <div class="stat"><div class="v">${d.answers.filter((a) => a.answer.trim()).length}</div><div class="l">Answers in</div></div>
      <div class="stat"><div class="v" style="color:${pending().length ? 'var(--red)' : 'var(--green)'}">${pending().length}</div><div class="l">Waiting to mark</div></div>
    </div>
    <div class="grid-2">
      <section class="card">
        <h3 style="margin-bottom:6px">Leaderboard</h3>
        <p class="muted small" style="margin:0 0 14px">Pending answers aren't counted until you mark them.</p>
        <div>${d.leaderboard.map((t, i) => `
          <div class="leader r${rankOf(d.leaderboard, i)}"><span class="rank">${rankOf(d.leaderboard, i)}</span>
            <span class="name">${esc(t.team)} ${t.finished ? '<span class="badge green">Submitted</span>' : ''} ${t.pending ? `<span class="badge blue">${t.pending} to mark</span>` : ''}</span>
            <span class="pts">${t.points}</span></div>`).join('') || '<p class="muted">No teams yet. Add them in the Teams tab of the Google Sheet.</p>'}</div>
      </section>
      <section class="card">
        <h3 style="margin-bottom:6px">Quiz controls</h3>
        <p class="muted small" style="margin:0 0 6px">${d.settings.opensAt ? `Opens ${esc(fmtDate(d.settings.opensAt))} · ` : ''}${d.settings.closesAt ? `Closes ${esc(fmtDate(d.settings.closesAt))}` : 'No closing time set'}. Change dates in the Settings tab of the sheet.</p>
        ${toggle('showLeaderboard', 'Show leaderboard to teams', 'Teams see the running totals.')}
        ${toggle('revealAnswers', 'Reveal answers & scores', 'All teams that have submitted, and everyone once the quiz closes, see the correct answers and their marks. To show only some teams, leave this off and use Show results in Teams.')}
      </section>
    </div>`;
  el.querySelectorAll('[data-setting]').forEach((input) => input.addEventListener('change', async () => {
    try {
      await call('setSetting', { password: state.password, key: input.dataset.setting, value: input.checked });
      d.settings[input.dataset.setting] = input.checked;
      toast('Saved');
    } catch (err) {
      input.checked = !input.checked;
      toast(err.message);
    }
  }));
}

function toggle(key, title, help) {
  return `<div class="toggle"><div><div style="font-weight:650">${esc(title)}</div><div class="muted small">${esc(help)}</div></div>
    <label class="switch"><input type="checkbox" data-setting="${key}" ${state.data.settings[key] ? 'checked' : ''}><span></span></label></div>`;
}

/* ---------------- Marking ---------------- */

function marking() {
  const d = state.data;
  const el = document.getElementById('tab');
  const groups = d.questions.map((q) => ({ q, items: answersFor(q.id).filter((a) => a.status === 'pending') })).filter((g) => g.items.length);
  if (!groups.length) {
    el.innerHTML = `<div class="card center-state"><div class="big">✅</div><h2 class="display">All marked</h2>
      <p class="muted">Free-text answers the quiz couldn't score on its own show up here. Exact matches, multiple choice, and answers naming both the artist and the song are scored automatically.</p></div>`;
    return;
  }
  el.innerHTML = groups.map(({ q, items }) => `
    <section class="card">
      <div class="q-head"><span class="q-num">${esc(q.round)}</span><span class="badge gold">${q.points} pt${q.points === 1 ? '' : 's'}</span></div>
      <h3 class="display" style="font-size:1.25rem;margin-bottom:6px">${esc(q.question)}</h3>
      <div class="muted small">Accepted: ${q.answers.map((a) => `<b style="color:var(--green)">${esc(a)}</b>`).join(' · ') || '—'}</div>
      <div style="margin-top:14px">
        ${items.map((a) => markCard(q, a)).join('')}
      </div>
    </section>`).join('');
  bindMarking(el);
}

function markCard(q, a) {
  const half = q.points / 2;
  // The backend pre-fills half points when an "Artist - Song" answer names only one of the two.
  const suggested = a.points != null && a.points > 0 && a.points < q.points;
  return `<div class="mark-card" data-team="${esc(a.team)}" data-qid="${esc(q.id)}">
    <div class="muted small">${esc(a.team)}</div>
    <div class="answer">${a.answer.trim() ? esc(a.answer) : '<span class="muted">Nothing typed: judge it on the call</span>'}</div>
    ${suggested ? `<div class="small" style="color:var(--gold);margin-top:4px">Suggested ${a.points}: names the artist or the song, not both</div>` : ''}
    <div class="mark-actions">
      <button class="btn sm danger" data-pts="0">✗ Wrong</button>
      <button class="btn sm ${suggested ? 'primary' : ''}" data-pts="${half}">½ ${half}</button>
      <button class="btn sm ${suggested ? '' : 'primary'}" data-pts="${q.points}">✓ Correct (${q.points})</button>
      <input type="number" step="0.5" placeholder="Other" aria-label="Custom points">
      <button class="btn sm" data-custom>Set</button>
    </div></div>`;
}

function bindMarking(el) {
  el.querySelectorAll('.mark-card').forEach((card) => {
    const go = (pts) => mark(card.dataset.team, card.dataset.qid, pts, card);
    card.querySelectorAll('[data-pts]').forEach((b) => b.addEventListener('click', () => go(Number(b.dataset.pts))));
    const input = card.querySelector('input');
    card.querySelector('[data-custom]').addEventListener('click', () => input.value !== '' && go(Number(input.value)));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && input.value !== '') go(Number(input.value)); });
  });
}

async function mark(team, qid, points, card) {
  card?.querySelectorAll('button').forEach((b) => (b.disabled = true));
  try {
    await call('mark', { password: state.password, team, qid, points });
    const a = state.data.answers.find((x) => x.team === team && x.qid === qid);
    if (a) Object.assign(a, { points, status: 'marked' });
    recomputeLeaderboard();
    if (state.tab === 'marking' && card) {
      card.style.transition = 'opacity .2s'; card.style.opacity = '0';
      setTimeout(render, 200);
    } else {
      toast(`${team}: ${points} pt${points === 1 ? '' : 's'}`);
      render();
    }
  } catch (err) {
    toast(err.message);
    card?.querySelectorAll('button').forEach((b) => (b.disabled = false));
  }
}

function recomputeLeaderboard() {
  const d = state.data;
  d.leaderboard.forEach((t) => {
    const mine = d.answers.filter((a) => a.team === t.team);
    t.pending = mine.filter((a) => a.status === 'pending').length;
    t.points = mine.filter((a) => a.status !== 'pending').reduce((s, a) => s + (a.points || 0), 0);
  });
  d.leaderboard.sort((a, b) => b.points - a.points || a.team.localeCompare(b.team));
}

/* ---------------- All answers ---------------- */

function allAnswers() {
  const d = state.data;
  const el = document.getElementById('tab');
  el.innerHTML = d.questions.map((q, i) => {
    const list = answersFor(q.id);
    return `<section class="card">
      <div class="q-head"><span class="q-num">${i + 1} · ${esc(q.round)}</span><span class="badge gold">${q.points} pt${q.points === 1 ? '' : 's'}</span>
        <span class="badge">${q.type === 'mc' ? 'Multiple choice' : 'Free text'}</span>
        ${q.media ? `<button class="btn ghost sm" data-media="${esc(q.media)}">▶ Show ${mediaKind(q.media) === 'audio' ? 'music' : 'picture'}</button>` : ''}</div>
      <h3 class="display" style="font-size:1.2rem;margin-bottom:6px">${esc(q.question)}</h3>
      <div class="muted small">Accepted: ${q.answers.map((a) => `<b style="color:var(--green)">${esc(a)}</b>`).join(' · ') || '—'}</div>
      <div class="media-slot"></div>
      ${list.length ? `<div class="table-wrap" style="margin-top:12px"><table>
        <thead><tr><th>Team</th><th>Answer</th><th>Status</th><th class="num">Points</th></tr></thead>
        <tbody>${list.map((a) => `<tr>
          <td>${esc(a.team)}</td><td>${a.answer ? esc(a.answer) : '<span class="muted">—</span>'}</td>
          <td>${{ auto: '<span class="badge">Auto</span>', pending: '<span class="badge blue">To mark</span>', marked: '<span class="badge green">Marked</span>' }[a.status] || ''}</td>
          <td class="num"><input class="pts-input" type="number" step="0.5" value="${a.points ?? ''}" data-team="${esc(a.team)}" data-qid="${esc(q.id)}" aria-label="Points"></td>
        </tr>`).join('')}</tbody></table></div>` : '<p class="muted small" style="margin-top:12px">No answers yet.</p>'}
    </section>`;
  }).join('') || '<div class="card"><p class="muted">No questions yet. Add them in the Questions tab of the Google Sheet.</p></div>';

  el.querySelectorAll('.pts-input').forEach((input) => {
    const commit = () => {
      const a = state.data.answers.find((x) => x.team === input.dataset.team && x.qid === input.dataset.qid);
      if (input.value === '' || Number(input.value) === a.points) return;
      mark(input.dataset.team, input.dataset.qid, Number(input.value));
    };
    input.addEventListener('change', commit);
    input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur());
  });
  el.querySelectorAll('[data-media]').forEach((b) => b.addEventListener('click', async () => {
    const slot = b.closest('section').querySelector('.media-slot');
    b.disabled = true;
    try {
      const src = await loadMedia(b.dataset.media, { password: state.password });
      slot.className = 'media media-slot';
      slot.style.marginTop = '12px';
      if (mediaKind(b.dataset.media) === 'audio') { slot.innerHTML = ''; slot.appendChild(audioPlayer(src)); }
      else { slot.innerHTML = `<img alt="" src="${src}" style="max-height:240px">`; slot.querySelector('img').onclick = () => lightbox(src); }
      b.remove();
    } catch (err) { toast(err.message); b.disabled = false; }
  }));
}

/* ---------------- Teams ---------------- */

function teams() {
  const d = state.data;
  const el = document.getElementById('tab');
  el.innerHTML = `<section class="card">
    <p class="muted small" style="margin:0 0 12px">Add teams and PINs in the Teams tab of the Google Sheet. Reopen a team if they submitted by mistake.
      Tick <b>Show results</b> to let a team that has submitted see the correct answers and their marks, while others are still playing.
      Turn off <b>On leaderboard</b> to keep a team off the scores other teams see (they still see their own; you see everyone).</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Team</th><th class="num">Answered</th><th class="num">Points</th><th class="num">To mark</th><th>Submitted</th><th>Show results</th><th>On leaderboard</th><th></th></tr></thead>
      <tbody>${d.teams.map((t) => {
        const lb = d.leaderboard.find((x) => x.team === t.team) || { points: 0, pending: 0 };
        const answered = d.answers.filter((a) => a.team === t.team && a.answer.trim()).length;
        return `<tr><td><b>${esc(t.team)}</b></td><td class="num">${answered}/${d.questions.length}</td><td class="num">${lb.points}</td>
          <td class="num">${lb.pending || ''}</td><td>${t.finishedAt ? esc(fmtDate(t.finishedAt)) : '<span class="muted">Not yet</span>'}</td>
          <td>${t.finishedAt
            ? `<label class="switch"><input type="checkbox" data-results="${esc(t.team)}" ${t.showResults || d.settings.revealAnswers ? 'checked' : ''} ${d.settings.revealAnswers ? 'disabled title="Everyone who has submitted sees results: Reveal answers is on"' : ''}><span></span></label>`
            : '<span class="muted small">After they submit</span>'}</td>
          <td><label class="switch"><input type="checkbox" data-shown="${esc(t.team)}" ${t.hideScore ? '' : 'checked'}><span></span></label></td>
          <td>${t.finishedAt ? `<button class="btn sm" data-reopen="${esc(t.team)}">Reopen</button>` : ''}</td></tr>`;
      }).join('')}</tbody></table></div></section>`;
  el.querySelectorAll('[data-results]').forEach((input) => input.addEventListener('change', async () => {
    const team = input.dataset.results;
    try {
      await call('setTeamResults', { password: state.password, team, value: input.checked });
      const t = d.teams.find((x) => x.team === team);
      if (t) t.showResults = input.checked;
      toast(input.checked ? `${team} can now see their results` : `Results hidden from ${team}`);
    } catch (err) {
      input.checked = !input.checked;
      toast(err.message);
    }
  }));
  el.querySelectorAll('[data-shown]').forEach((input) => input.addEventListener('change', async () => {
    const team = input.dataset.shown;
    try {
      await call('setTeamHidden', { password: state.password, team, value: !input.checked });
      const t = d.teams.find((x) => x.team === team);
      if (t) t.hideScore = !input.checked;
      toast(input.checked ? `${team} is back on the leaderboard` : `${team} is hidden from other teams' leaderboard`);
    } catch (err) {
      input.checked = !input.checked;
      toast(err.message);
    }
  }));
  el.querySelectorAll('[data-reopen]').forEach((b) => b.addEventListener('click', async () => {
    const ok = await modal({ title: `Reopen ${b.dataset.reopen}?`, body: 'They will be able to change their answers again until they resubmit.', confirm: 'Reopen' });
    if (!ok) return;
    try {
      await call('reopenTeam', { password: state.password, team: b.dataset.reopen });
      await load();
      toast('Reopened');
    } catch (err) { toast(err.message); }
  }));
}

/* ---------------- CSV ---------------- */

function exportCsv() {
  const d = state.data;
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Team', 'Round', 'Question ID', 'Question', 'Answer', 'Accepted', 'Points', 'Status'].map(cell).join(',')];
  for (const t of d.teams) {
    for (const q of d.questions) {
      const a = d.answers.find((x) => x.team === t.team && x.qid === q.id);
      lines.push([t.team, q.round, q.id, q.question, a?.answer, q.answers.join(' | '), a?.points, a?.status || 'none'].map(cell).join(','));
    }
  }
  lines.push('', ['Team', 'Total', 'Pending'].map(cell).join(','));
  d.leaderboard.forEach((t) => lines.push([t.team, t.points, t.pending].map(cell).join(',')));
  const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: 'xmas-quiz-results.csv' });
  link.click();
  URL.revokeObjectURL(url);
}
