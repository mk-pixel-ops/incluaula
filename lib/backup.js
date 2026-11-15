'use strict';
// Respaldo cifrado de la base de datos en un repositorio PRIVADO de GitHub (gratis).
// Sirve para hostings gratuitos que borran el disco al reiniciar (por ejemplo Render).
// Se activa solo si existen BACKUP_REPO, BACKUP_TOKEN y BACKUP_KEY.
//   BACKUP_REPO     usuario/repositorio (privado)        BACKUP_TOKEN  token con permiso «Contents: Read and write»
//   BACKUP_KEY      frase secreta para cifrar (AES-256-GCM, no se sube a ningún lado)
//   BACKUP_BRANCH   rama (por defecto main)              BACKUP_INTERVAL_MIN  cada cuántos minutos (por defecto 5)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const E = process.env;
const enabled = !!(E.BACKUP_REPO && E.BACKUP_TOKEN && E.BACKUP_KEY);
const API = (E.BACKUP_API || 'https://api.github.com').replace(/\/+$/, '');
const BRANCH = E.BACKUP_BRANCH || 'main';
const FILE = 'incluaula-backup.bin';
const DB_PATH = E.DB_PATH || path.join(__dirname, '..', 'data', 'incluaula.db');
let lastHash = '', lastSha = null, busy = false;
const log = (m) => console.log(`  [respaldo] ${m}`);

async function gh(method, url, body) {
  const r = await fetch(`${API}/repos/${E.BACKUP_REPO}/${url}`, {
    method, headers: { authorization: `Bearer ${E.BACKUP_TOKEN}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'incluaula-backup', 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
  });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* sin cuerpo */ }
  return { status: r.status, json };
}
function seal(buf) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', crypto.scryptSync(E.BACKUP_KEY, salt, 32), iv);
  const enc = Buffer.concat([c.update(zlib.gzipSync(buf)), c.final()]);
  return Buffer.concat([Buffer.from('IAB1'), salt, iv, c.getAuthTag(), enc]);
}
function open(buf) {
  if (buf.subarray(0, 4).toString() !== 'IAB1') throw new Error('formato de respaldo desconocido');
  const salt = buf.subarray(4, 20), iv = buf.subarray(20, 32), tag = buf.subarray(32, 48);
  const d = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(E.BACKUP_KEY, salt, 32), iv); d.setAuthTag(tag);
  return zlib.gunzipSync(Buffer.concat([d.update(buf.subarray(48)), d.final()]));
}

// Antes de abrir la base: si el disco está vacío, se recupera el último respaldo.
async function restore() {
  if (!enabled) return;
  if (fs.existsSync(DB_PATH)) { log('la base ya existe en este equipo; no se restaura'); return; }
  for (let i = 1; i <= 4; i++) {
    try {
      const meta = await gh('GET', `contents/${FILE}?ref=${encodeURIComponent(BRANCH)}`);
      if (meta.status === 404) { log('todavía no hay respaldo; se empieza con una base nueva'); return; }
      if (meta.status !== 200) throw new Error(`GitHub respondió ${meta.status}`);
      lastSha = meta.json.sha;
      const blob = await gh('GET', `git/blobs/${meta.json.sha}`);
      if (blob.status !== 200) throw new Error(`GitHub respondió ${blob.status} al bajar el respaldo`);
      const raw = Buffer.from(blob.json.content, 'base64');
      let db;
      try { db = open(raw); } catch (e) { console.error('  [respaldo] No se pudo descifrar: ¿BACKUP_KEY es la misma de antes?'); process.exit(1); }
      fs.mkdirSync(path.dirname(DB_PATH), { recursive: true }); fs.writeFileSync(DB_PATH, db);
      lastHash = crypto.createHash('sha256').update(db).digest('hex');
      log(`base restaurada (${(db.length / 1024).toFixed(0)} KB)`); return;
    } catch (e) { log(`intento ${i}/4 falló: ${e.message}`); await new Promise((r) => setTimeout(r, 2000 * i)); }
  }
  // Sin poder confirmar si había datos, NO se arranca: así no se sobrescribe el respaldo con una base vacía.
  console.error('  [respaldo] No se pudo consultar el respaldo. Se detiene el arranque para no perder datos.'); process.exit(1);
}

async function backupNow(db) {
  if (!enabled || busy) return false; busy = true;
  const tmp = path.join(os.tmpdir(), `incluaula-snap-${process.pid}.db`);
  try {
    fs.rmSync(tmp, { force: true });
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const data = fs.readFileSync(tmp); const hash = crypto.createHash('sha256').update(data).digest('hex');
    if (hash === lastHash) return false;
    const content = seal(data).toString('base64');
    for (let i = 0; i < 2; i++) {
      if (!lastSha) { const m = await gh('GET', `contents/${FILE}?ref=${encodeURIComponent(BRANCH)}`); lastSha = m.status === 200 ? m.json.sha : null; }
      const r = await gh('PUT', `contents/${FILE}`, { message: `Respaldo ${new Date().toISOString()}`, content, branch: BRANCH, ...(lastSha ? { sha: lastSha } : {}) });
      if (r.status === 200 || r.status === 201) { lastSha = r.json.content.sha; lastHash = hash; log(`respaldo guardado (${(data.length / 1024).toFixed(0)} KB)`); return true; }
      if (r.status === 409 || r.status === 422) { lastSha = null; continue; }
      throw new Error(`GitHub respondió ${r.status}${r.json && r.json.message ? ': ' + r.json.message : ''}`);
    }
    return false;
  } catch (e) { log(`no se pudo guardar: ${e.message}`); return false; } finally { fs.rmSync(tmp, { force: true }); busy = false; }
}

function start(db) {
  if (!enabled) return;
  const every = Math.max(1, Number(E.BACKUP_INTERVAL_MIN) || 5) * 60e3;
  log(`activo: se guarda cada ${every / 60e3} min en ${E.BACKUP_REPO} (cifrado)`);
  setTimeout(() => backupNow(db), Number(E.BACKUP_FIRST_DELAY_S || 20) * 1000).unref();
  setInterval(() => backupNow(db), every).unref();
}
module.exports = { enabled, restore, start, backupNow };
