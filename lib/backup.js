'use strict';
// Respaldo cifrado de la base de datos en un repositorio PRIVADO de GitHub (gratis).
// Sirve para hostings gratuitos que borran el disco al reiniciar (por ejemplo Render).
// Se activa solo si existen BACKUP_REPO, BACKUP_TOKEN y BACKUP_KEY.
// Además (o en su lugar) puede guardarse en Google Drive: GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET, GDRIVE_REFRESH_TOKEN
//   GDRIVE_FOLDER_ID (opcional)   GDRIVE_INTERVAL_MIN (cada cuántos minutos, por defecto 60)   GDRIVE_KEEP (copias que se conservan, por defecto 20)
//   Con el permiso «drive.file» el sistema crea y usa su propia carpeta «IncluAula-Respaldos».
//   BACKUP_REPO     usuario/repositorio (privado)        BACKUP_TOKEN  token con permiso «Contents: Read and write»
//   BACKUP_KEY      frase secreta para cifrar (AES-256-GCM, no se sube a ningún lado)
//   BACKUP_BRANCH   rama (por defecto main)              BACKUP_INTERVAL_MIN  cada cuántos minutos (por defecto 5)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const E = process.env;
const ghOn = !!(E.BACKUP_REPO && E.BACKUP_TOKEN && E.BACKUP_KEY);
const driveOn = !!(E.BACKUP_KEY && E.GDRIVE_CLIENT_ID && E.GDRIVE_CLIENT_SECRET && E.GDRIVE_REFRESH_TOKEN);
const enabled = ghOn || driveOn;
const API = (E.BACKUP_API || 'https://api.github.com').replace(/\/+$/, '');
const BRANCH = E.BACKUP_BRANCH || 'main';
const FILE = 'incluaula-backup.bin';
const DB_PATH = E.DB_PATH || path.join(__dirname, '..', 'data', 'incluaula.db');
let lastHash = '', lastDriveHash = '', lastDriveAt = 0, lastSha = null, busy = false;
const state = { github: { enabled: ghOn, last_ok: null, error: null }, drive: { enabled: driveOn, last_ok: null, error: null, name: null } };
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


// ------------------------------------------------------------------ Google Drive
const G_TOKEN = E.GDRIVE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const G_API = (E.GDRIVE_API || 'https://www.googleapis.com/drive/v3').replace(/\/+$/, '');
const G_UP = (E.GDRIVE_UPLOAD || 'https://www.googleapis.com/upload/drive/v3').replace(/\/+$/, '');
let gTok = null, gExp = 0, gFolder = E.GDRIVE_FOLDER_ID || null;
async function gAuth() {
  if (gTok && Date.now() < gExp - 30e3) return gTok;
  const r = await fetch(G_TOKEN, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ client_id: E.GDRIVE_CLIENT_ID, client_secret: E.GDRIVE_CLIENT_SECRET, refresh_token: E.GDRIVE_REFRESH_TOKEN, grant_type: 'refresh_token' }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Google no entregó el permiso (${r.status}${j.error ? ' ' + j.error : ''})`);
  gTok = j.access_token; gExp = Date.now() + (j.expires_in || 3600) * 1000; return gTok;
}
async function g(method, url, opts = {}) {
  const r = await fetch(url, { method, headers: { authorization: `Bearer ${await gAuth()}`, ...(opts.headers || {}) }, body: opts.body, signal: AbortSignal.timeout(60000) });
  if (opts.raw) { if (!r.ok) throw new Error(`Drive respondió ${r.status}`); return Buffer.from(await r.arrayBuffer()); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Drive respondió ${r.status}${j.error && j.error.message ? ': ' + j.error.message : ''}`);
  return j;
}
async function gFolderId() {
  if (gFolder) return gFolder;
  const q = encodeURIComponent("name='IncluAula-Respaldos' and mimeType='application/vnd.google-apps.folder' and trashed=false");
  const f = await g('GET', `${G_API}/files?q=${q}&fields=files(id)&pageSize=1`);
  if (f.files && f.files[0]) return (gFolder = f.files[0].id);
  const c = await g('POST', `${G_API}/files?fields=id`, { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'IncluAula-Respaldos', mimeType: 'application/vnd.google-apps.folder' }) });
  return (gFolder = c.id);
}
async function driveList(n = 30) {
  if (!driveOn) return [];
  const folder = await gFolderId();
  const q = encodeURIComponent(`'${folder}' in parents and name contains 'incluaula-backup' and trashed=false`);
  const f = await g('GET', `${G_API}/files?q=${q}&orderBy=createdTime%20desc&pageSize=${n}&fields=files(id,name,size,createdTime)`);
  return f.files || [];
}
async function driveUpload(buf) {
  const folder = await gFolderId();
  const name = `incluaula-backup-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')}.bin`;
  const bnd = 'iab' + crypto.randomBytes(8).toString('hex');
  const body = Buffer.concat([Buffer.from(`--${bnd}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [folder] })}\r\n--${bnd}\r\ncontent-type: application/octet-stream\r\n\r\n`), buf, Buffer.from(`\r\n--${bnd}--`)]);
  await g('POST', `${G_UP}/files?uploadType=multipart&fields=id,name`, { headers: { 'content-type': `multipart/related; boundary=${bnd}` }, body });
  const keep = Math.max(2, Number(E.GDRIVE_KEEP) || 20);
  const files = await driveList(100);
  for (const old of files.slice(keep)) { try { await g('DELETE', `${G_API}/files/${old.id}`); } catch { /* se intentará de nuevo la próxima vez */ } }
  return name;
}
async function driveLatest() {
  const files = await driveList(1);
  return files[0] ? g('GET', `${G_API}/files/${files[0].id}?alt=media`, { raw: true }) : null;
}

// Antes de abrir la base: si el disco está vacío, se recupera el último respaldo (GitHub y, si no hay, Google Drive).
async function latestRaw() {
  if (ghOn) {
    const meta = await gh('GET', `contents/${FILE}?ref=${encodeURIComponent(BRANCH)}`);
    if (meta.status === 200) {
      lastSha = meta.json.sha;
      const blob = await gh('GET', `git/blobs/${meta.json.sha}`);
      if (blob.status !== 200) throw new Error(`GitHub respondió ${blob.status} al bajar el respaldo`);
      return Buffer.from(blob.json.content, 'base64');
    }
    if (meta.status !== 404) throw new Error(`GitHub respondió ${meta.status}`);
  }
  return driveOn ? driveLatest() : null;
}
async function restore() {
  if (!enabled) return;
  if (fs.existsSync(DB_PATH)) { log('la base ya existe en este equipo; no se restaura'); return; }
  for (let i = 1; i <= 4; i++) {
    try {
      const raw = await latestRaw();
      if (!raw) { log('todavía no hay respaldo; se empieza con una base nueva'); return; }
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

// opts.force: sube también a Drive aunque no haya pasado el intervalo (botón «Respaldar ahora» y apagado del servidor).
async function backupNow(db, opts = {}) {
  if (!enabled || busy) return false; busy = true;
  const tmp = path.join(os.tmpdir(), `incluaula-snap-${process.pid}.db`);
  let did = false;
  try {
    fs.rmSync(tmp, { force: true });
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const data = fs.readFileSync(tmp); const hash = crypto.createHash('sha256').update(data).digest('hex');
    let sealed = null; const seal1 = () => (sealed ||= seal(data));
    if (ghOn && hash !== lastHash) {
      try {
        const content = seal1().toString('base64');
        for (let i = 0; i < 2; i++) {
          if (!lastSha) { const m = await gh('GET', `contents/${FILE}?ref=${encodeURIComponent(BRANCH)}`); lastSha = m.status === 200 ? m.json.sha : null; }
          const r = await gh('PUT', `contents/${FILE}`, { message: `Respaldo ${new Date().toISOString()}`, content, branch: BRANCH, ...(lastSha ? { sha: lastSha } : {}) });
          if (r.status === 200 || r.status === 201) { lastSha = r.json.content.sha; lastHash = hash; state.github.last_ok = Date.now(); state.github.error = null; did = true; log(`respaldo guardado (${(data.length / 1024).toFixed(0)} KB)`); break; }
          if (r.status === 409 || r.status === 422) { lastSha = null; continue; }
          throw new Error(`GitHub respondió ${r.status}${r.json && r.json.message ? ': ' + r.json.message : ''}`);
        }
      } catch (e) { state.github.error = e.message; log(`no se pudo guardar en GitHub: ${e.message}`); }
    }
    const every = Math.max(1, Number(E.GDRIVE_INTERVAL_MIN) || 60) * 60e3;
    if (driveOn && hash !== lastDriveHash && (opts.force || Date.now() - lastDriveAt >= every)) {
      try {
        state.drive.name = await driveUpload(seal1()); lastDriveHash = hash; lastDriveAt = Date.now(); state.drive.last_ok = lastDriveAt; state.drive.error = null; did = true;
        log(`copia en Google Drive: ${state.drive.name}`);
      } catch (e) { state.drive.error = e.message; log(`no se pudo guardar en Google Drive: ${e.message}`); }
    }
    return did;
  } catch (e) { log(`no se pudo guardar: ${e.message}`); return false; } finally { fs.rmSync(tmp, { force: true }); busy = false; }
}

function start(db) {
  if (!enabled) return;
  const every = Math.max(1, Number(E.BACKUP_INTERVAL_MIN) || 5) * 60e3;
  if (ghOn) log(`activo: se guarda cada ${every / 60e3} min en ${E.BACKUP_REPO} (cifrado)`);
  if (driveOn) log(`Google Drive activo: copia cifrada cada ${Math.max(1, Number(E.GDRIVE_INTERVAL_MIN) || 60)} min`);
  setTimeout(() => backupNow(db), Number(E.BACKUP_FIRST_DELAY_S || 20) * 1000).unref();
  setInterval(() => backupNow(db), every).unref();
}
const getState = () => ({ ...state, github: { ...state.github }, drive: { ...state.drive } });
module.exports = { enabled, ghOn, driveOn, restore, start, backupNow, getState, driveList };
