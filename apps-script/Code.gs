/**
 * Christmas Quiz backend — Google Apps Script web app bound to a Google Sheet.
 *
 * Setup (see README.md):
 *   1. In "Xmas Quiz/Private" create a Google Sheet, open Extensions → Apps Script, paste this file.
 *   2. Change ADMIN_PASSWORD below.
 *   3. Run `setup` once (creates the tabs with sample data).
 *   4. Deploy → New deployment → Web app, execute as Me, access Anyone.
 *   5. Put the /exec URL into config.js in the website.
 *
 * Tabs:
 *   Settings  key | value
 *   Teams     team | pin | finishedAt | showResults | hideScore   (rows without a PIN, or starting with a link, are ignored)
 *   Questions id | round | type | question | media | options | answer | points | past
 *             (past: optional year of the old family quiz a question comes from, shown as a badge)
 *   Answers   team | qid | answer | updatedAt | points | status
 *
 * Media: the Questions "media" column holds a file name from the "Public" folder that sits next to
 * the Private folder (Xmas Quiz/Public). Files are streamed only to signed-in teams, so the folder
 * does not need to be shared. A full https:// URL also works.
 */

const ADMIN_PASSWORD = 'change-me';
const MEDIA_FOLDER_NAME = 'Public';
const MAX_MEDIA_BYTES = 8 * 1024 * 1024;

const SHEETS = {
  settings: ['key', 'value'],
  teams: ['team', 'pin', 'finishedAt', 'showResults', 'hideScore'],
  questions: ['id', 'round', 'type', 'question', 'media', 'options', 'answer', 'points', 'past'],
  answers: ['team', 'qid', 'answer', 'updatedAt', 'points', 'status'],
};
const TAB = { settings: 'Settings', teams: 'Teams', questions: 'Questions', answers: 'Answers' };

/* ------------------------------------------------------------------ */
/* HTTP entry points                                                   */
/* ------------------------------------------------------------------ */

function doGet() {
  return json_({ ok: true, service: 'xmasquiz' });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'Bad request' });
  }
  try {
    const handler = ACTIONS[body.action];
    if (!handler) throw new UserError('Unknown action');
    return json_(Object.assign({ ok: true }, handler(body)));
  } catch (err) {
    if (err instanceof UserError) return json_({ ok: false, error: err.message });
    console.error(err && err.stack ? err.stack : err);
    return json_({ ok: false, error: 'Server error' });
  }
}

const ACTIONS = {
  login: function (b) {
    const name = String(b.team || '').trim();
    const pin = String(b.pin || '').trim();
    const team = readRows_('teams').find(function (t) {
      return norm_(t.team) === norm_(name) && String(t.pin).trim() === pin;
    });
    if (!team || !name) throw new UserError('Team name or PIN not recognised');
    return { token: makeToken_(String(team.team)), team: String(team.team) };
  },

  quiz: function (b) {
    const team = requireTeam_(b.token);
    const settings = publicSettings_();
    const state = quizState_(settings);
    const teamRow = findTeam_(team);
    const finished = !!teamRow.finishedAt;
    // Everyone sees results once revealed (submitted teams straight away, the rest when it closes);
    // the quizmaster can also show results to chosen submitted teams while others are still playing.
    const reveal = (settings.revealAnswers && (state === 'closed' || finished)) || (finished && bool_(teamRow.showResults));
    const mine = {};
    readRows_('answers').forEach(function (a) {
      if (a.team === team) mine[a.qid] = a;
    });

    let questions = [];
    if (state !== 'notOpen') {
      questions = readRows_('questions').filter(function (q) { return q.id !== ''; }).map(function (q) {
        const out = {
          id: String(q.id),
          round: String(q.round || 'Round'),
          type: String(q.type || 'text').toLowerCase(),
          question: String(q.question || ''),
          media: String(q.media || ''),
          options: splitList_(q.options),
          points: num_(q.points, 1),
          past: String(q.past || '').trim(),
        };
        const a = mine[out.id];
        out.myAnswer = a ? String(a.answer) : '';
        if (reveal) {
          out.correct = splitList_(q.answer)[0] || '';
          out.myPoints = a ? (a.status === 'pending' ? null : num_(a.points, 0)) : 0;
          out.myStatus = a ? String(a.status) : 'none';
        }
        return out;
      });
    }
    return {
      team: team,
      settings: settings,
      state: state,
      finished: finished,
      reveal: reveal,
      questions: questions,
    };
  },

  save: function (b) {
    const team = requireTeam_(b.token);
    const qid = String(b.qid || '');
    const answer = String(b.answer == null ? '' : b.answer).slice(0, 500);
    return withLock_(function () {
      const settings = publicSettings_();
      if (quizState_(settings) !== 'open') throw new UserError('The quiz is not open for answers');
      if (findTeam_(team).finishedAt) throw new UserError('Your team has already submitted');
      const q = readRows_('questions').find(function (r) { return String(r.id) === qid; });
      if (!q) throw new UserError('Unknown question');
      const scored = autoScore_(q, answer);
      upsertAnswer_(team, qid, {
        answer: answer,
        updatedAt: new Date().toISOString(),
        points: scored.points === null ? '' : scored.points,
        status: scored.status,
      });
      return { savedAt: new Date().toISOString() };
    });
  },

  finish: function (b) {
    const team = requireTeam_(b.token);
    return withLock_(function () {
      const sheet = sheet_('teams');
      const rows = sheet.getDataRange().getValues();
      for (let i = 1; i < rows.length; i++) {
        if (String(rows[i][0]) === team) {
          if (!rows[i][2]) sheet.getRange(i + 1, 3).setValue(new Date().toISOString());
          addCreativeForJudging_(team);
          return {};
        }
      }
      throw new UserError('Unknown team');
    });
  },

  leaderboard: function (b) {
    const me = requireTeam_(b.token);
    if (!publicSettings_().showLeaderboard) throw new UserError('The leaderboard is hidden for now');
    const hidden = {};
    readRows_('teams').forEach(function (t) { if (bool_(t.hideScore)) hidden[String(t.team)] = true; });
    return { leaderboard: leaderboard_().filter(function (t) { return !hidden[t.team] || t.team === me; }) };
  },

  media: function (b) {
    if (b.password) requireAdmin_(b.password); else requireTeam_(b.token);
    const name = String(b.name || '');
    const used = readRows_('questions').some(function (q) { return String(q.media).trim() === name; });
    if (!name || !used) throw new UserError('Unknown media file');
    const files = mediaFolder_().getFilesByName(name);
    if (!files.hasNext()) throw new UserError('Media file "' + name + '" is missing from the Public folder');
    const blob = files.next().getBlob();
    const bytes = blob.getBytes();
    if (bytes.length > MAX_MEDIA_BYTES) throw new UserError('Media file "' + name + '" is too large (max 8 MB)');
    return { mime: blob.getContentType() || mimeFromName_(name), data: Utilities.base64Encode(bytes) };
  },

  /* ---------------- admin ---------------- */

  adminData: function (b) {
    requireAdmin_(b.password);
    const questions = readRows_('questions').filter(function (q) { return q.id !== ''; }).map(function (q) {
      return {
        id: String(q.id),
        round: String(q.round || 'Round'),
        type: String(q.type || 'text').toLowerCase(),
        question: String(q.question || ''),
        media: String(q.media || ''),
        options: splitList_(q.options),
        answers: splitList_(q.answer),
        points: num_(q.points, 1),
        past: String(q.past || '').trim(),
      };
    });
    const answers = readRows_('answers').map(function (a) {
      return {
        team: String(a.team),
        qid: String(a.qid),
        answer: String(a.answer),
        updatedAt: dateStr_(a.updatedAt),
        points: a.points === '' ? null : num_(a.points, 0),
        status: String(a.status),
      };
    });
    const teams = readRows_('teams').filter(function (t) { return t.team !== ''; }).map(function (t) {
      return { team: String(t.team), finishedAt: dateStr_(t.finishedAt), showResults: bool_(t.showResults), hideScore: bool_(t.hideScore) };
    });
    const settings = publicSettings_();
    return {
      settings: settings,
      state: quizState_(settings),
      questions: questions,
      answers: answers,
      teams: teams,
      leaderboard: leaderboard_(),
    };
  },

  mark: function (b) {
    requireAdmin_(b.password);
    const team = String(b.team || '');
    const qid = String(b.qid || '');
    const points = Number(b.points);
    if (!isFinite(points)) throw new UserError('Points must be a number');
    return withLock_(function () {
      const ok = upsertAnswer_(team, qid, { points: points, status: 'marked' }, true);
      if (!ok) throw new UserError('No answer to mark');
      return {};
    });
  },

  setSetting: function (b) {
    requireAdmin_(b.password);
    const allowed = ['showLeaderboard', 'revealAnswers'];
    if (allowed.indexOf(b.key) < 0) throw new UserError('Setting cannot be changed here');
    return withLock_(function () {
      const sheet = sheet_('settings');
      const rows = sheet.getDataRange().getValues();
      for (let i = 1; i < rows.length; i++) {
        if (String(rows[i][0]) === b.key) {
          sheet.getRange(i + 1, 2).setValue(b.value ? 'TRUE' : 'FALSE');
          return {};
        }
      }
      sheet.appendRow([b.key, b.value ? 'TRUE' : 'FALSE']);
      return {};
    });
  },

  /** Show (or hide) the correct answers and marks to one team that has submitted. */
  setTeamResults: function (b) {
    requireAdmin_(b.password);
    return setTeamFlag_(b.team, 'showResults', b.value);
  },

  setTeamHidden: function (b) {
    requireAdmin_(b.password);
    return setTeamFlag_(b.team, 'hideScore', b.value);
  },

  reopenTeam: function (b) {
    requireAdmin_(b.password);
    return withLock_(function () {
      const sheet = sheet_('teams');
      const rows = sheet.getDataRange().getValues();
      for (let i = 1; i < rows.length; i++) {
        if (String(rows[i][0]) === String(b.team)) {
          sheet.getRange(i + 1, 3).setValue('');
          return {};
        }
      }
      throw new UserError('Unknown team');
    });
  },
};

/* ------------------------------------------------------------------ */
/* Scoring                                                             */
/* ------------------------------------------------------------------ */

/** Creative questions a team left blank still need judging (they may present on the call). */
function addCreativeForJudging_(team) {
  const answered = {};
  readRows_('answers').forEach(function (a) { if (a.team === team) answered[a.qid] = true; });
  readRows_('questions').forEach(function (q) {
    if (q.id && /creative/i.test(String(q.round || '')) && !answered[q.id]) {
      upsertAnswer_(team, q.id, { answer: '', updatedAt: new Date().toISOString(), points: '', status: 'pending' });
    }
  });
}

function autoScore_(q, answer) {
  // The Creative round is judged by the quizmaster: never scored automatically, even if left blank
  // (families may present their entry on the call rather than type it).
  if (/creative/i.test(String(q.round || ''))) return { points: null, status: 'pending' };
  const pts = num_(q.points, 1);
  const keys = splitList_(q.answer);
  if (!String(answer).trim()) return { points: 0, status: 'auto' };
  const type = String(q.type || 'text').toLowerCase();
  const given = normAnswer_(answer);
  const hit = keys.some(function (k) { return normAnswer_(k) === given; });
  if (type === 'mc') return { points: hit ? pts : 0, status: 'auto' };
  // Free text: exact (normalised) match scores automatically.
  if (hit) return { points: pts, status: 'auto' };
  // "Artist - Song" keys: both parts named, in any order and wording, scores in full. One part
  // waits for the host with half points suggested; neither waits with no suggestion.
  let best = 0;
  keys.forEach(function (k) {
    const m = artistSongMatch_(k, given);
    if (m) best = Math.max(best, (m.artist ? 1 : 0) + (m.song ? 1 : 0));
  });
  if (best === 2) return { points: pts, status: 'auto' };
  if (best === 1) return { points: pts / 2, status: 'pending' };
  return { points: null, status: 'pending' };
}

const NAME_STOPWORDS_ = ['and', 'the', 'feat', 'featuring', 'with', 'his', 'her', 'their', 'orchestra'];

/**
 * For a key written "Artist - Song", says which parts a normalised answer names, or null when the
 * key has no " - ". The song counts when its title appears (with or without any bracketed part, or
 * the bracketed part alone), ignoring spaces, or when all its distinctive words appear. The artist
 * counts when the full name appears or any distinctive word of it does (e.g. a surname).
 */
function artistSongMatch_(key, given) {
  const parts = String(key).split(/\s+[-–—]\s+/);
  if (parts.length < 2) return null;
  const artist = parts[0];
  const song = parts.slice(1).join(' - ');
  const padded = ' ' + given + ' ';
  const has = function (phrase) { return !!phrase && padded.indexOf(' ' + phrase + ' ') >= 0; };

  const bracket = (song.match(/\(([^)]*)\)/) || [])[1] || '';
  const songs = [song, song.replace(/\([^)]*\)/g, ' '), bracket].map(normAnswer_).filter(Boolean);
  const compact = given.replace(/ /g, '');
  const songHit = songs.some(function (t) {
    if (has(t)) return true;
    const c = t.replace(/ /g, '');
    if (c.length >= 6 && compact.indexOf(c) >= 0) return true; // "every day" vs "everyday"
    // every distinctive word present, in any order: "walk the line" for "I Walk the Line"
    const w = t.split(' ').filter(function (x) { return x.length >= 3 && NAME_STOPWORDS_.indexOf(x) < 0; });
    return w.length >= 2 && w.every(has);
  });

  const a = normAnswer_(artist);
  const words = a.split(' ').filter(function (w) { return w.length >= 3 && NAME_STOPWORDS_.indexOf(w) < 0; });
  const artistHit = has(a) || words.some(has);
  return { artist: artistHit, song: songHit };
}

function setTeamFlag_(team, name, value) {
  return withLock_(function () {
    const sheet = sheet_('teams');
    const col = SHEETS.teams.indexOf(name) + 1;
    if (!String(sheet.getRange(1, col).getValue()).trim()) sheet.getRange(1, col).setValue(name);
    const rows = sheet.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][0]).trim() === String(team)) {
        sheet.getRange(i + 1, col).setValue(value ? 'TRUE' : '');
        return {};
      }
    }
    throw new UserError('Unknown team');
  });
}

function leaderboard_() {
  const totals = {};
  readRows_('teams').forEach(function (t) {
    if (t.team !== '') totals[t.team] = { team: String(t.team), points: 0, pending: 0, answered: 0, finished: !!t.finishedAt };
  });
  readRows_('answers').forEach(function (a) {
    const t = totals[a.team];
    if (!t) return;
    if (String(a.answer).trim()) t.answered++;
    if (a.status === 'pending') t.pending++;
    else t.points += num_(a.points, 0);
  });
  return Object.keys(totals).map(function (k) { return totals[k]; })
    .sort(function (a, b) { return b.points - a.points || a.team.localeCompare(b.team); });
}

/* ------------------------------------------------------------------ */
/* Auth                                                                */
/* ------------------------------------------------------------------ */

function secret_() {
  const props = PropertiesService.getScriptProperties();
  let s = props.getProperty('TOKEN_SECRET');
  if (!s) {
    s = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('TOKEN_SECRET', s);
  }
  return s;
}

function sign_(text) {
  const bytes = Utilities.computeHmacSha256Signature(text, secret_());
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, '');
}

function makeToken_(team) {
  const payload = Utilities.base64EncodeWebSafe(team, Utilities.Charset.UTF_8).replace(/=+$/, '');
  return payload + '.' + sign_(payload);
}

function requireTeam_(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2 || sign_(parts[0]) !== parts[1]) throw new UserError('Please sign in again');
  const team = Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString();
  if (!findTeam_(team)) throw new UserError('Please sign in again');
  return team;
}

function requireAdmin_(password) {
  if (!password || String(password) !== ADMIN_PASSWORD || ADMIN_PASSWORD === 'change-me') {
    throw new UserError(ADMIN_PASSWORD === 'change-me'
      ? 'Set ADMIN_PASSWORD in Code.gs and redeploy first'
      : 'Wrong admin password');
  }
}

/* ------------------------------------------------------------------ */
/* Sheet helpers                                                       */
/* ------------------------------------------------------------------ */

function sheet_(key) {
  const s = SpreadsheetApp.getActive().getSheetByName(TAB[key]);
  if (!s) throw new Error('Missing tab ' + TAB[key] + ' — run setup()');
  return s;
}

function readRows_(key) {
  const values = sheet_(key).getDataRange().getValues();
  const head = SHEETS[key];
  const rows = values.slice(1).map(function (row) {
    const o = {};
    head.forEach(function (h, i) { o[h] = row[i] === undefined ? '' : row[i]; });
    if ('team' in o) o.team = String(o.team).trim();
    if ('qid' in o) o.qid = String(o.qid);
    if (key === 'questions') o.id = String(o.id).trim(); // a stray space must not turn a blank row into a question
    return o;
  });
  // A team needs a name and a PIN. Notes kept on the Teams tab (such as links) are ignored, so they
  // can't be signed into and don't show on the leaderboard.
  if (key === 'teams') return rows.filter(isTeamRow_);
  return rows;
}

function isTeamRow_(t) {
  return t.team !== '' && String(t.pin).trim() !== '' && !/^(https?:\/\/|www\.)/i.test(t.team);
}

function findTeam_(team) {
  return readRows_('teams').find(function (t) { return t.team === team; });
}

/** Insert or update a team's answer row. With onlyExisting, returns false instead of inserting. */
function upsertAnswer_(team, qid, fields, onlyExisting) {
  const sheet = sheet_('answers');
  const head = SHEETS.answers;
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === team && String(rows[i][1]) === qid) {
      const row = rows[i].slice(0, head.length);
      head.forEach(function (h, j) { if (h in fields) row[j] = fields[h]; });
      sheet.getRange(i + 1, 1, 1, 3).setNumberFormat('@'); // keep answers like "2-1" from becoming dates
      sheet.getRange(i + 1, 1, 1, head.length).setValues([row]);
      return true;
    }
  }
  if (onlyExisting) return false;
  // Write as plain text: appendRow would let Sheets turn an id like "2.10" into the number 2.1 (which
  // then matches question 2.1 and never its own row, so every save added a row) and "2-1" into a date.
  const r = sheet.getLastRow() + 1;
  sheet.getRange(r, 1, 1, 3).setNumberFormat('@'); // team, qid and answer stay as typed
  sheet.getRange(r, 1, 1, head.length).setValues([head.map(function (h) {
    if (h === 'team') return team;
    if (h === 'qid') return qid;
    return h in fields ? fields[h] : '';
  })]);
  return true;
}

function publicSettings_() {
  const map = {};
  readRows_('settings').forEach(function (r) { map[String(r.key)] = r.value; });
  return {
    title: String(map.title || 'Christmas Quiz'),
    subtitle: String(map.subtitle || ''),
    opensAt: dateStr_(map.opensAt),
    closesAt: dateStr_(map.closesAt),
    showLeaderboard: bool_(map.showLeaderboard),
    revealAnswers: bool_(map.revealAnswers),
  };
}

function quizState_(settings) {
  const now = Date.now();
  if (settings.opensAt && now < Date.parse(settings.opensAt)) return 'notOpen';
  if (settings.closesAt && now >= Date.parse(settings.closesAt)) return 'closed';
  return 'open';
}

function mediaFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('MEDIA_FOLDER_ID');
  if (id) return DriveApp.getFolderById(id);
  // Look for a sibling of the folder holding this spreadsheet: Xmas Quiz/Private/<sheet> → Xmas Quiz/Public
  const parents = DriveApp.getFileById(SpreadsheetApp.getActive().getId()).getParents();
  while (parents.hasNext()) {
    const grand = parents.next().getParents();
    while (grand.hasNext()) {
      const found = grand.next().getFoldersByName(MEDIA_FOLDER_NAME);
      if (found.hasNext()) {
        const folder = found.next();
        props.setProperty('MEDIA_FOLDER_ID', folder.getId());
        return folder;
      }
    }
  }
  throw new Error('Could not find the ' + MEDIA_FOLDER_NAME + ' folder next to the Private folder');
}

function mimeFromName_(name) {
  const ext = String(name).split('.').pop().toLowerCase();
  return ({ svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4' })[ext] || 'application/octet-stream';
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const result = fn();
    SpreadsheetApp.flush(); // make writes visible before the next request takes the lock
    return result;
  } finally { lock.releaseLock(); }
}

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function UserError(message) { this.message = message; }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function splitList_(v) {
  return String(v == null ? '' : v).split('|').map(function (s) { return s.trim(); }).filter(Boolean);
}

function num_(v, fallback) {
  const n = Number(v);
  return v === '' || v == null || !isFinite(n) ? fallback : n;
}

function bool_(v) {
  return v === true || /^(true|yes|1)$/i.test(String(v).trim());
}

function dateStr_(v) {
  if (!v) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v) ? '' : v.toISOString();
  const t = Date.parse(String(v));
  return isNaN(t) ? '' : new Date(t).toISOString();
}

function norm_(s) {
  return String(s).trim().toLowerCase().replace(/\s+/g, ' ');
}

function normAnswer_(s) {
  return String(s)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/['‘’`]/g, '') // "it's" and "its" match
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(the|a|an) /, '');
}

/* ------------------------------------------------------------------ */
/* One-off setup: run from the Apps Script editor                      */
/* ------------------------------------------------------------------ */

function setup() {
  const ss = SpreadsheetApp.getActive();
  const closes = new Date(Date.now() + 14 * 24 * 3600 * 1000);
  const samples = {
    settings: [
      ['title', 'The Family Christmas Quiz'],
      ['subtitle', 'Answer at your own pace — one login per family.'],
      ['opensAt', ''],
      ['closesAt', closes.toISOString()],
      ['showLeaderboard', 'FALSE'],
      ['revealAnswers', 'FALSE'],
    ],
    teams: [
      ['The Smiths', '1234', ''],
      ['Team Grandma', '2512', ''],
    ],
    questions: [
      ['q1', 'Christmas Classics', 'mc', 'In which country did the tradition of the Christmas tree begin?', '', 'Germany|England|Norway|USA', 'Germany', 1],
      ['q2', 'Christmas Classics', 'text', 'What is the name of the reindeer with the red nose?', '', '', 'Rudolph|Rudolf', 1],
      ['q3', 'Christmas Classics', 'mc', 'How many gifts are given in total in "The Twelve Days of Christmas"?', '', '78|144|364|12', '364', 2],
      ['q4', 'Picture Round', 'text', 'What festive object is this?', 'picture-1.svg', '', 'Snowflake', 1],
      ['q5', 'Picture Round', 'mc', 'Which decoration is shown here?', 'picture-2.svg', 'Bauble|Bell|Star|Wreath', 'Bell', 1],
      ['q6', 'Music Round', 'text', 'Name this tune.', 'music-1.wav', '', 'Jingle Bells', 2],
      ['q7', 'Music Round', 'text', 'Who wrote the tune you just heard?', '', '', 'James Lord Pierpont|James Pierpont|Pierpont', 1],
    ],
    answers: [],
  };
  Object.keys(TAB).forEach(function (key) {
    let sh = ss.getSheetByName(TAB[key]);
    if (!sh) sh = ss.insertSheet(TAB[key]);
    if (key === 'teams' || key === 'answers') {
      sh.getRange('A:C').setNumberFormat('@'); // keep PINs like 0123, names and ids as text
    }
    if (sh.getLastRow() === 0) {
      sh.appendRow(SHEETS[key]);
      samples[key].forEach(function (r) { sh.appendRow(r); });
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, SHEETS[key].length).setFontWeight('bold');
    }
  });
  const sheet1 = ss.getSheetByName('Sheet1');
  if (sheet1 && sheet1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sheet1);
  secret_();
  console.log('Media folder: ' + mediaFolder_().getName());
}
