// Local preview: serves the site and runs apps-script/Code.gs against an in-memory fake Google Sheet.
//
//   ADMIN_PASSWORD=secret MEDIA_DIR="/path/to/Xmas Quiz/Public" node dev/server.mjs
//
// Leave apiUrl empty in config.js so the site talks to /api here. Data resets when the server stops.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 8080);
const MEDIA_DIR = process.env.MEDIA_DIR || '';
const ADMIN = process.env.ADMIN_PASSWORD || 'admin';

/* ---------------- fake Google services ---------------- */

class Sheet {
  constructor(name) { this.name = name; this.rows = []; }
  getName() { return this.name; }
  getLastRow() { return this.rows.length; }
  appendRow(row) { this.rows.push(row.map((v) => (v === undefined ? '' : v))); }
  setFrozenRows() {}
  getDataRange() {
    const width = Math.max(1, ...this.rows.map((r) => r.length));
    return { getValues: () => (this.rows.length ? this.rows : [[]]).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? '')) };
  }
  getRange(a, col, nrows = 1, ncols = 1) {
    const sheet = this;
    if (typeof a === 'string') return { setNumberFormat() { return this; }, setFontWeight() { return this; } };
    return {
      getValue() { return (sheet.rows[a - 1] || [])[col - 1] ?? ''; },
      setValue(v) { (sheet.rows[a - 1] ||= [])[col - 1] = v; return this; },
      setValues(vals) {
        vals.forEach((r, i) => r.forEach((v, j) => { (sheet.rows[a - 1 + i] ||= [])[col - 1 + j] = v; }));
        return this;
      },
      setNumberFormat() { return this; },
      setFontWeight() { return this; },
    };
  }
}

const sheets = new Map();
const spreadsheet = {
  getId: () => 'mock-sheet',
  getSheetByName: (n) => sheets.get(n) || null,
  insertSheet: (n) => { const s = new Sheet(n); sheets.set(n, s); return s; },
  getSheets: () => [...sheets.values()],
  deleteSheet: (s) => sheets.delete(s.name),
};

const iter = (items) => { let i = 0; return { hasNext: () => i < items.length, next: () => items[i++] }; };
const mimeOf = (f) => ({ '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.mp4': 'video/mp4' })[path.extname(f).toLowerCase()] || 'application/octet-stream';
const publicFolder = {
  getId: () => 'mock-public',
  getName: () => 'Public',
  getFilesByName: (name) => {
    const file = MEDIA_DIR && path.join(MEDIA_DIR, path.basename(name));
    if (!file || !fs.existsSync(file)) return iter([]);
    return iter([{ getBlob: () => ({ getBytes: () => [...fs.readFileSync(file)], getContentType: () => mimeOf(file) }) }]);
  },
};
const quizFolder = { getFoldersByName: (n) => iter(n === 'Public' ? [publicFolder] : []) };
const privateFolder = { getParents: () => iter([quizFolder]) };

const toBuf = (v) => (typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v.map((b) => b & 255)));
const props = {};
const context = vm.createContext({
  console,
  SpreadsheetApp: { getActive: () => spreadsheet, flush: () => {} },
  DriveApp: { getFileById: () => ({ getParents: () => iter([privateFolder]) }), getFolderById: () => publicFolder },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ content: s, setMimeType() { return this; } }) },
  Utilities: {
    Charset: { UTF_8: 'utf8' },
    getUuid: () => crypto.randomUUID(),
    computeHmacSha256Signature: (text, key) => [...crypto.createHmac('sha256', key).update(text).digest()].map((b) => (b > 127 ? b - 256 : b)),
    base64EncodeWebSafe: (v) => toBuf(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
    base64DecodeWebSafe: (s) => [...Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')],
    base64Encode: (v) => toBuf(v).toString('base64'),
    newBlob: (bytes) => ({ getDataAsString: () => toBuf(bytes).toString('utf8') }),
  },
});

const code = fs.readFileSync(path.join(ROOT, 'apps-script/Code.gs'), 'utf8')
  .replace(/const ADMIN_PASSWORD = '.*?';/, `const ADMIN_PASSWORD = ${JSON.stringify(ADMIN)};`);
vm.runInContext(code, context, { filename: 'Code.gs' });
context.setup();
// Optional: QUESTIONS_JSON=/path/to/rows.json (an array of Questions-tab rows, header first) replaces the sample questions.
if (process.env.QUESTIONS_JSON) {
  const rows = JSON.parse(fs.readFileSync(process.env.QUESTIONS_JSON, 'utf8'));
  sheets.get('Questions').rows = rows;
  console.log(`Loaded ${rows.length - 1} question rows from ${process.env.QUESTIONS_JSON}`);
}
console.log(MEDIA_DIR ? `Media from ${MEDIA_DIR}` : 'MEDIA_DIR not set: picture and music questions will show an error');

/* ---------------- HTTP ---------------- */

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };

http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/api') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const out = context.doPost({ postData: { contents: body } });
      setTimeout(() => { // imitate Apps Script latency
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(out.content);
      }, 250);
    });
    return;
  }
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(ROOT + path.sep) || /[\\/](apps-script|dev|\.git)([\\/]|$)/.test(file.slice(ROOT.length)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('Not found'); return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => {
  console.log(`Quiz:  http://localhost:${PORT}/        (team "The Smiths", PIN 1234)`);
  console.log(`Admin: http://localhost:${PORT}/admin.html (password "${ADMIN}")`);
});
