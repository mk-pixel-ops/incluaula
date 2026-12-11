'use strict';
// Pruebas de operación: bloqueo de cuentas, registro de accesos, métricas, SLA, soporte con Jira y respaldo en Google Drive.
// Usa servicios externos falsos (Jira, Drive y webhook), por lo que no necesita internet.
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const base = 5200 + Math.floor(Math.random() * 400);
const MOCK = base, PORT = base + 450;
const seen = { jira: [], hook: [], drive: { tokens: 0, files: [], folders: 0, nextId: 1 } };

function readBody(req) { return new Promise((r) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(Buffer.concat(c))); }); }
const mock = http.createServer(async (req, res) => {
  const body = await readBody(req); const u = new URL(req.url, 'http://x');
  const json = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o || {})); };
  const D = seen.drive;
  if (u.pathname === '/jira/rest/api/3/issue') { seen.jira.push({ auth: req.headers.authorization, body: JSON.parse(body) }); return json(201, { key: 'SCRUM-901' }); }
  if (u.pathname === '/hook') { seen.hook.push(JSON.parse(body)); return json(200); }
  if (u.pathname === '/token') { D.tokens++; return json(200, { access_token: 'tok', expires_in: 3600 }); }
  if (req.headers.authorization !== 'Bearer tok' && u.pathname.startsWith('/drive')) return json(401, { error: { message: 'no autorizado' } });
  if (u.pathname === '/drive/files' && req.method === 'GET') {
    const q = u.searchParams.get('q') || '';
    if (q.includes('mimeType')) return json(200, { files: D.folders ? [{ id: 'F1' }] : [] });
    return json(200, { files: [...D.files].reverse().map((f) => ({ id: f.id, name: f.name, size: String(f.data.length), createdTime: f.t })) });
  }
  if (u.pathname === '/drive/files' && req.method === 'POST') { D.folders++; return json(200, { id: 'F1' }); }
  if (u.pathname === '/upload/files' && req.method === 'POST') {
    const ct = req.headers['content-type']; const bnd = '--' + ct.split('boundary=')[1];
    const parts = body.toString('latin1').split(bnd).filter((p) => p.trim() && p.trim() !== '--');
    const meta = JSON.parse(parts[0].split('\r\n\r\n')[1].trim());
    const raw = parts[1].slice(parts[1].indexOf('\r\n\r\n') + 4, parts[1].lastIndexOf('\r\n'));
    const f = { id: 'f' + D.nextId++, name: meta.name, parents: meta.parents, data: Buffer.from(raw, 'latin1'), t: new Date().toISOString() };
    D.files.push(f); return json(200, { id: f.id, name: f.name });
  }
  const m = u.pathname.match(/^\/drive\/files\/(\w+)$/);
  if (m && req.method === 'GET') { const f = D.files.find((x) => x.id === m[1]); if (!f) return json(404); res.writeHead(200); return res.end(f.data); }
  if (m && req.method === 'DELETE') { D.files = D.files.filter((x) => x.id !== m[1]); res.writeHead(204); return res.end(); }
  json(404);
}).listen(MOCK, '127.0.0.1');

const tmp = (n) => path.join(os.tmpdir(), `iop-${process.pid}-${n}.db`);
const clean = (f) => { for (const x of ['', '-wal', '-shm']) fs.rmSync(f + x, { force: true }); };
function start(dbFile, extra = {}) {
  const M = `http://127.0.0.1:${MOCK}`;
  const env = { ...process.env, PORT: String(PORT), DB_PATH: dbFile, METRICS_TOKEN: 'mt', SLA_WEBHOOK_URL: `${M}/hook`, SLA_P95_MS: '1', SLA_CHECK_S: '3600',
    JIRA_BASE_URL: `${M}/jira`, JIRA_EMAIL: 'equipo@x.pe', JIRA_API_TOKEN: 'jt', JIRA_PROJECT: 'SCRUM',
    BACKUP_KEY: 'frase-secreta', GDRIVE_CLIENT_ID: 'id', GDRIVE_CLIENT_SECRET: 'sec', GDRIVE_REFRESH_TOKEN: 'rt', GDRIVE_TOKEN_URL: `${M}/token`, GDRIVE_API: `${M}/drive`, GDRIVE_UPLOAD: `${M}/upload`, BACKUP_FIRST_DELAY_S: '3600', ...extra };
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  child.log = () => out; child.exited = new Promise((r) => child.on('exit', (c) => r(c)));
  return child;
}
async function up() { for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/api/auth/me`)).ok) return; } catch { /* aún no */ } await new Promise((r) => setTimeout(r, 150)); } throw new Error('el servidor no arrancó'); }
async function api(method, url, body, cookie, headers = {}) {
  const r = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, headers: { 'content-type': 'application/json', 'x-incluaula': '1', ...(cookie ? { cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { r, status: r.status, data: ct.includes('json') ? await r.json().catch(() => ({})) : await r.text() };
}
const cookieOf = (r) => (r.headers.getSetCookie() || []).map((c) => c.split(';')[0]).join('; ');
async function login(email, password) { const x = await api('POST', '/api/auth/login', { email, password }); return { ...x, cookie: cookieOf(x.r) }; }

(async () => {
  const A = tmp('a'), B = tmp('b'); [A, B].forEach(clean);
  let ok = 0; const pass = (m) => { ok++; console.log('  ✓', m); };
  let s = start(A); await up();
  const adm = await login('admin@incluaula.edu.pe', 'Admin123!'); assert.equal(adm.status, 200);

  // 1) Bloqueo a los 3 intentos y desbloqueo por el administrador
  const T = 'docente@incluaula.edu.pe';
  assert.equal((await login(T, 'mala1')).status, 401);
  assert.equal((await login(T, 'mala2')).status, 401);
  const third = await login(T, 'mala3'); assert.equal(third.status, 423); assert.match(third.data.error, /administrador/);
  assert.equal((await login(T, 'Docente123!')).status, 423); pass('la cuenta se bloquea al tercer intento y ni la clave correcta entra');
  const list = (await api('GET', '/api/admin/users', null, adm.cookie)).data.users.find((u) => u.email === T); assert.equal(list.locked, true);
  assert.equal((await api('POST', `/api/admin/users/${list.id}/unlock`, {}, (await login('estudiante@incluaula.edu.pe', 'Estudiante123!')).cookie)).status, 403); pass('un estudiante no puede desbloquear cuentas');
  assert.equal((await api('POST', `/api/admin/users/${list.id}/unlock`, {}, adm.cookie)).status, 200);
  assert.equal((await login(T, 'Docente123!')).status, 200); pass('el administrador desbloquea y la persona vuelve a entrar');
  // un ingreso correcto reinicia el conteo
  await login(T, 'x1'); await login(T, 'x2'); assert.equal((await login(T, 'Docente123!')).status, 200); assert.equal((await login(T, 'y1')).status, 401); pass('un ingreso correcto reinicia el conteo de intentos');
  // el administrador solo se bloquea 15 minutos (para no dejar el sistema sin acceso)
  const mk = await api('POST', '/api/admin/users', { name: 'Admin Dos', email: 'admin2@incluaula.edu.pe', role: 'admin' }, adm.cookie);
  for (let i = 0; i < 2; i++) await login('admin2@incluaula.edu.pe', 'zz' + i);
  const al = await login('admin2@incluaula.edu.pe', 'zz3'); assert.equal(al.status, 423); assert.match(al.data.error, /15 minutos/); pass('las cuentas de administrador se bloquean solo 15 minutos');

  // 2) Registro de accesos
  const lg = (await api('GET', '/api/admin/login-log?limit=100', null, adm.cookie)).data;
  assert.ok(lg.entries.some((e) => e.ok === 1 && e.email === T) && lg.entries.some((e) => e.ok === 0 && e.reason === 'bloqueada_ahora')); assert.ok(lg.summary.fail_24h >= 5);
  assert.equal((await api('GET', '/api/admin/login-log', null, (await login('docente@incluaula.edu.pe', 'Docente123!')).cookie)).status, 403);
  const csv = await api('GET', '/api/admin/login-log.csv', null, adm.cookie); assert.equal(csv.status, 200); assert.match(csv.data, /fecha,correo/); assert.match(csv.data, /docente@incluaula.edu.pe/);
  pass('el registro de accesos guarda éxitos y fallos, es solo del administrador y se descarga en CSV');

  // 3) Métricas de Prometheus
  assert.equal((await api('GET', '/metrics')).status, 401);
  const mt = await api('GET', '/metrics', null, null, { authorization: 'Bearer mt' }); assert.equal(mt.status, 200);
  for (const k of ['incluaula_http_requests_total', 'incluaula_http_request_duration_seconds_bucket', 'process_resident_memory_bytes', 'incluaula_accounts_locked', 'incluaula_login_total{result="ok"}', 'incluaula_sla_ok']) assert.ok(mt.data.includes(k), `falta ${k}`);
  pass('/metrics exige token y expone peticiones, latencia, memoria, bloqueos y SLA');

  // 4) SLA: con una meta imposible (1 ms) se incumple, se registra y se avisa por webhook
  for (let i = 0; i < 25; i++) await api('GET', '/api/auth/me');
  const sla = (await api('GET', '/api/admin/sla', null, adm.cookie)).data;
  assert.ok(sla.events.some((e) => e.kind === 'incumplido' && e.indicator === 'latencia_p95')); assert.ok(seen.hook.some((h) => /SLA incumplido/.test(h.text))); pass('un SLA incumplido queda registrado y se avisa por webhook');

  // 5) Soporte con Jira
  const st = await login('estudiante@incluaula.edu.pe', 'Estudiante123!');
  assert.equal((await api('POST', '/api/support', { subject: 'ab', detail: 'corto' }, st.cookie)).status, 400);
  const t = await api('POST', '/api/support', { kind: 'incidente', subject: 'No carga la transcripción', detail: 'En la clase de hoy no aparecía el texto en mi celular.' }, st.cookie);
  assert.equal(t.status, 200); assert.equal(t.data.ticket.jira_key, 'SCRUM-901');
  const j = seen.jira[0]; assert.equal(j.auth, 'Basic ' + Buffer.from('equipo@x.pe:jt').toString('base64')); assert.equal(j.body.fields.project.key, 'SCRUM'); assert.match(j.body.fields.summary, /No carga la transcripción/);
  assert.equal((await api('GET', '/api/support/mine', null, st.cookie)).data.tickets.length, 1); pass('una solicitud de soporte crea la incidencia en Jira y queda en «mis solicitudes»');
  // El enlace al portal de Jira y los enlaces a las incidencias son solo del administrador
  const cs = (await api('GET', '/api/support/config', null, st.cookie)).data, ca = (await api('GET', '/api/support/config', null, adm.cookie)).data;
  assert.equal(cs.portal_url, ''); assert.ok(ca.portal_url);
  const ms = (await api('GET', '/api/support/mine', null, st.cookie)).data.tickets[0]; assert.equal(ms.jira_key, 'SCRUM-901'); assert.equal(ms.jira_url, null);
  assert.ok((await api('GET', '/api/admin/support', null, adm.cookie)).data.tickets[0].jira_url);
  pass('el portal y los enlaces de Jira solo los ve el administrador');

  // 6) Versiones (sin iniciar sesión)
  const v = (await api('GET', '/api/versions')).data; assert.equal(v.current.version, require('../package.json').version); assert.ok(v.history.length >= 3); pass('el historial de versiones se puede consultar');

  // 7) Respaldo en Google Drive y restauración desde Drive
  const mk2 = await api('POST', '/api/admin/users', { name: 'Persona en Drive', email: 'drive@incluaula.edu.pe', role: 'estudiante' }, adm.cookie); assert.equal(mk2.status, 200);
  const run1 = await api('POST', '/api/admin/backup/run', {}, adm.cookie); assert.equal(run1.status, 200); assert.equal(run1.data.saved, true);
  assert.equal(seen.drive.files.length, 1); assert.equal(seen.drive.folders, 1); assert.ok(!seen.drive.files[0].data.includes('drive@incluaula.edu.pe'), 'cifrado');
  const bs = (await api('GET', '/api/admin/backup', null, adm.cookie)).data; assert.equal(bs.drive.enabled, true); assert.equal(bs.files.length, 1); pass('«Respaldar ahora» sube una copia cifrada a Drive (en su propia carpeta)');
  s.kill('SIGTERM'); await s.exited;
  s = start(B); await up(); const adm2 = await login('admin@incluaula.edu.pe', 'Admin123!');
  assert.ok(JSON.stringify((await api('GET', '/api/admin/users', null, adm2.cookie)).data).includes('drive@incluaula.edu.pe')); pass('con un disco vacío, los datos vuelven desde Google Drive');
  s.kill('SIGTERM'); await s.exited;
  // 8) Si no se puede consultar Drive, no arranca con una base vacía
  const C = tmp('c'); clean(C); seen.drive.tokens = 0;
  s = start(C, { GDRIVE_TOKEN_URL: `http://127.0.0.1:1/token` }); assert.notEqual(await s.exited, 0); pass('si Drive no responde, no arranca con una base vacía');
  [A, B, C].forEach(clean); mock.close();
  console.log(`\n${ok} pruebas de operación correctas.`);
})().catch((e) => { console.error('  ✗', e.message); console.error(e.stack.split('\n').slice(1, 4).join('\n')); process.exit(1); });
