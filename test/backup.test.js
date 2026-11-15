'use strict';
// Prueba del respaldo cifrado: se guarda en un «GitHub» falso, se borra el disco y se recupera todo.
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const MOCK = 4600 + Math.floor(Math.random() * 300), PORT = MOCK + 400;
const store = { content: null, sha: null, puts: 0, failGet: false };
const mock = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => { b += c; });
  req.on('end', () => {
    const send = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o || {})); };
    if (req.headers.authorization !== 'Bearer tok') return send(401, { message: 'Bad credentials' });
    if (req.method === 'GET' && req.url.includes('/contents/')) { if (store.failGet) return send(500); return store.content ? send(200, { sha: store.sha }) : send(404); }
    if (req.method === 'GET' && req.url.includes('/git/blobs/')) return send(200, { content: store.content });
    if (req.method === 'PUT') { const j = JSON.parse(b); store.content = j.content; store.sha = 'sha' + (++store.puts); return send(store.puts > 1 ? 200 : 201, { content: { sha: store.sha } }); }
    send(404);
  });
}).listen(MOCK, '127.0.0.1');

const tmp = (n) => path.join(os.tmpdir(), `iab-${process.pid}-${n}.db`);
const clean = (f) => { for (const x of ['', '-wal', '-shm']) fs.rmSync(f + x, { force: true }); };
function start(dbFile, key = 'frase-secreta') {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT), DB_PATH: dbFile, BACKUP_REPO: 'u/r', BACKUP_TOKEN: 'tok', BACKUP_KEY: key, BACKUP_API: `http://127.0.0.1:${MOCK}`, BACKUP_FIRST_DELAY_S: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  child.log = () => out; child.exited = new Promise((r) => child.on('exit', (c) => r(c)));
  return child;
}
async function up() { for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/api/auth/me`)).ok) return; } catch { /* aún no */ } await new Promise((r) => setTimeout(r, 150)); } throw new Error('el servidor no arrancó'); }
async function api(method, url, body, cookie) {
  const r = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, headers: { 'content-type': 'application/json', 'x-incluaula': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { r, data: await r.json().catch(() => ({})) };
}
async function admin() { const { r } = await api('POST', '/api/auth/login', { email: 'admin@incluaula.edu.pe', password: 'Admin123!' }); return (r.headers.getSetCookie() || []).map((c) => c.split(';')[0]).join('; '); }
const wait = async (f, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };

(async () => {
  const A = tmp('a'), B = tmp('b'), C = tmp('c'), D = tmp('d'); [A, B, C, D].forEach(clean);
  let ok = 0; const pass = (m) => { ok++; console.log('  ✓', m); };
  // 1) Servidor nuevo: sin respaldo previo, arranca y guarda
  let s = start(A); await up(); const ck = await admin();
  const created = await api('POST', '/api/admin/users', { name: 'Persona Respaldada', email: 'respaldo@incluaula.edu.pe', role: 'estudiante' }, ck);
  assert.equal(created.r.status, 200); pass('el servidor nuevo arranca y se crea una cuenta');
  // el respaldo se guarda solo tras el primer intervalo; al apagar se hace el último
  s.kill('SIGTERM'); await s.exited;
  assert.ok(store.content && store.puts >= 1, 'se subió un respaldo'); pass('al apagarse se sube el respaldo');
  assert.ok(!Buffer.from(store.content, 'base64').includes('respaldo@incluaula.edu.pe'), 'el respaldo no es texto legible'); pass('el respaldo está cifrado (no se puede leer)');
  // 2) Disco nuevo (como al reiniciar un hosting gratuito): se restaura todo
  s = start(B); await up(); const ck2 = await admin();
  const users = (await api('GET', '/api/admin/users', null, ck2)).data;
  assert.ok(JSON.stringify(users).includes('respaldo@incluaula.edu.pe')); pass('con un disco vacío, los datos vuelven desde el respaldo');
  s.kill('SIGTERM'); await s.exited;
  // 3) Clave equivocada: no arranca ni pisa el respaldo
  const before = store.puts; s = start(C, 'otra-frase'); assert.notEqual(await s.exited, 0); assert.equal(store.puts, before); pass('con otra clave no arranca y no sobrescribe el respaldo');
  // 4) GitHub caído: no arranca (para no reemplazar datos con una base vacía)
  store.failGet = true; s = start(D); assert.notEqual(await s.exited, 0); assert.equal(store.puts, before); pass('si no se puede consultar el respaldo, no arranca con base vacía');
  [A, B, C, D].forEach(clean); mock.close();
  console.log(`\n${ok} pruebas de respaldo correctas.`);
})().catch((e) => { console.error('FALLÓ', e); mock.close(); process.exit(1); });
