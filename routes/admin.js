'use strict';
const crypto = require('node:crypto');
const { route, apiStats } = require('../lib/app');
const { all, get, run, tx, audit, settings, DB_PATH } = require('../lib/db');
const U = require('../lib/util');
const { hub } = require('../lib/hub');

const A = { roles: ['admin'] };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ROLES = ['admin', 'docente', 'estudiante'];
const tempPassword = () => `${crypto.randomBytes(4).toString('hex')}A${crypto.randomInt(10, 99)}`;
const userRow = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, active: !!u.active, created_at: u.created_at, last_login: u.last_login, locked: !!u.locked_at && (u.role !== 'admin' || Date.now() - u.locked_at < 15 * 60e3), failed_logins: u.failed_logins || 0, locked_at: u.locked_at || null });

route('GET', '/api/admin/overview', A, () => {
  const n = (sql, ...p) => get(sql, ...p).n;
  const day = Date.now() - 86400e3;
  return {
    users: Object.fromEntries(all('SELECT role, COUNT(*) n FROM users GROUP BY role').map((r) => [r.role, r.n])),
    classes: { total: n('SELECT COUNT(*) n FROM classes'), live: n("SELECT COUNT(*) n FROM classes WHERE status='en_vivo'"), finished: n("SELECT COUNT(*) n FROM classes WHERE status='finalizada'"), published: n("SELECT COUNT(*) n FROM classes WHERE published!='ninguno'") },
    content: { segments: n('SELECT COUNT(*) n FROM segments'), questions: n('SELECT COUNT(*) n FROM questions'), alerts: n('SELECT COUNT(*) n FROM alerts'), pulses: n('SELECT COUNT(*) n FROM pulse_events'), confusion: n('SELECT COUNT(*) n FROM confusion_moments') },
    today: { logins: n("SELECT COUNT(*) n FROM audit_log WHERE action='auth.login' AND created_at>?", day), failed: n("SELECT COUNT(*) n FROM audit_log WHERE action='auth.login_fallido' AND created_at>?", day) },
    recent_resets: all("SELECT a.id, a.created_at, u.id user_id, u.name, u.email FROM audit_log a JOIN users u ON u.id=a.user_id WHERE a.action='auth.recuperacion_solicitada' ORDER BY a.id DESC LIMIT 8"),
  };
});

// ------------------------------------------------------------------ Usuarios (RF-37)
route('GET', '/api/admin/users', A, ({ query }) => {
  const q = `%${U.clean(query.q, 60).toLowerCase()}%`;
  const rows = all("SELECT * FROM users WHERE role!='invitado' AND (lower(name) LIKE ? OR lower(email) LIKE ?) ORDER BY role, name LIMIT 300", q, q);
  return { users: rows.map(userRow), guests: get("SELECT COUNT(*) n FROM users WHERE role='invitado'").n };
});

async function createUser({ name, email, role }, actor, ip) {
  name = U.str(name, 'El nombre', 3, 80);
  email = U.str(email, 'El correo', 5, 120).toLowerCase();
  if (!EMAIL_RE.test(email)) throw U.bad(`El correo «${email}» no es válido.`);
  U.oneOf(role, ROLES, 'El rol');
  if (get('SELECT 1 x FROM users WHERE email=?', email)) throw U.bad(`Ya existe una cuenta con el correo ${email}.`);
  const pw = tempPassword();
  const id = Number(run('INSERT INTO users(name,email,pass_hash,role,created_at) VALUES(?,?,?,?,?)', name, email, await U.hashPassword(pw), role, Date.now()).lastInsertRowid);
  audit(actor.id, 'admin.usuario_creado', `${email} (${role})`, ip);
  return { user: userRow(get('SELECT * FROM users WHERE id=?', id)), temp_password: pw };
}
route('POST', '/api/admin/users', A, ({ user, body, ip }) => createUser(body, user, ip));

route('PATCH', '/api/admin/users/:id', A, async ({ user, params, body, ip }) => {
  const t = get('SELECT * FROM users WHERE id=?', Number(params.id));
  if (!t || t.role === 'invitado') throw U.notFound('No se encontró al usuario.');
  const out = {};
  if (body.role !== undefined || body.active !== undefined) {
    const role = body.role ?? t.role; U.oneOf(role, ROLES, 'El rol');
    const active = body.active === undefined ? t.active : body.active ? 1 : 0;
    if (t.id === user.id && (role !== 'admin' || !active)) throw U.bad('No puedes quitarte el rol de administrador ni desactivar tu propia cuenta.');
    run('UPDATE users SET role=?, active=? WHERE id=?', role, active, t.id);
    if (!active) run('DELETE FROM sessions WHERE user_id=?', t.id);
    audit(user.id, 'admin.usuario_modificado', `${t.email}: rol ${role}, activo ${active}`, ip);
  }
  if (body.name) run('UPDATE users SET name=? WHERE id=?', U.str(body.name, 'El nombre', 3, 80), t.id);
  if (body.reset) { // restablecimiento asistido: la persona recibe una clave temporal
    const pw = tempPassword();
    run('UPDATE users SET pass_hash=?, failed_logins=0, locked_at=NULL, lock_reason=NULL WHERE id=?', await U.hashPassword(pw), t.id);
    run('DELETE FROM sessions WHERE user_id=?', t.id);
    audit(user.id, 'admin.clave_restablecida', t.email, ip);
    out.temp_password = pw;
  }
  out.user = userRow(get('SELECT * FROM users WHERE id=?', t.id));
  return out;
});

// Enlace de recuperación (el servidor no envía correos: el administrador lo entrega)
route('POST', '/api/admin/users/:id/reset-link', A, ({ user, params, req, ip }) => {
  const t = get("SELECT * FROM users WHERE id=? AND role!='invitado'", Number(params.id));
  if (!t) throw U.notFound();
  const tk = U.token(24);
  run('INSERT INTO reset_tokens(id,user_id,expires_at,created_at) VALUES(?,?,?,?)', U.sha256(tk), t.id, Date.now() + 30 * 60e3, Date.now());
  audit(user.id, 'admin.enlace_recuperacion', t.email, ip);
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0];
  return { link: `${proto}://${host}/#/restablecer/${tk}`, expires_min: 30 };
});

// Carga masiva por CSV: nombre,correo,rol
route('POST', '/api/admin/users/import', { roles: ['admin'], limit: 400 * 1024 }, async ({ user, body, ip }) => {
  const lines = String(body.csv || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) throw U.bad('Pega al menos una línea con el formato: nombre, correo, rol.');
  if (lines.length > 300) throw U.bad('El máximo por carga es de 300 filas.');
  const report = [];
  for (const [i, line] of lines.entries()) {
    const cols = line.split(/[;,\t]/).map((c) => c.trim());
    if (i === 0 && /correo|email/i.test(line) && !cols[1]?.includes('@')) continue; // encabezado
    try {
      const r = await createUser({ name: cols[0], email: cols[1], role: (cols[2] || 'estudiante').toLowerCase() }, user, ip);
      report.push({ line: i + 1, ok: true, email: r.user.email, name: r.user.name, role: r.user.role, temp_password: r.temp_password });
    } catch (e) { report.push({ line: i + 1, ok: false, error: e.message, raw: line.slice(0, 80) }); }
  }
  return { report, created: report.filter((r) => r.ok).length, failed: report.filter((r) => !r.ok).length };
});

// ------------------------------------------------------------------ Clases (solo metadatos: el administrador no lee contenido privado)
route('GET', '/api/admin/classes', A, () => ({
  classes: all(`SELECT c.id, c.title, c.status, c.published, c.archived, c.suspended, c.suspend_reason, c.created_at, c.started_at, c.ended_at, co.name course, u.name teacher,
      (SELECT COUNT(*) FROM segments s WHERE s.class_id=c.id) segments,
      (SELECT COUNT(*) FROM participants p WHERE p.class_id=c.id AND p.status='admitted') students
    FROM classes c JOIN courses co ON co.id=c.course_id JOIN users u ON u.id=c.teacher_id ORDER BY c.created_at DESC LIMIT 200`),
}));

// Suspender / reactivar: sin leer el contenido; el motivo es obligatorio y queda en la auditoría.
route('POST', '/api/admin/classes/:id/suspend', A, ({ user, params, body, ip }) => {
  const C = require('../lib/ctx');
  const cls = C.getClass(params.id);
  const reason = U.str(body.reason, 'El motivo', 10, 300);
  run('UPDATE classes SET suspended=1, suspend_reason=? WHERE id=?', reason, cls.id);
  audit(user.id, 'clase.suspendida', `#${cls.id} «${cls.title}» (${cls.teacher_name}). Motivo: ${reason}`, ip);
  hub.emit(cls.id, 'state', { status: 'suspendida' }, 'all');
  return { ok: true };
});
route('POST', '/api/admin/classes/:id/reactivate', A, ({ user, params, ip }) => {
  const C = require('../lib/ctx');
  const cls = C.getClass(params.id);
  run('UPDATE classes SET suspended=0, suspend_reason=NULL WHERE id=?', cls.id);
  audit(user.id, 'clase.reactivada', `#${cls.id} «${cls.title}» (${cls.teacher_name})`, ip);
  hub.emit(cls.id, 'state', { status: cls.status }, 'all');
  return { ok: true };
});

// ------------------------------------------------------------------ Auditoría y métricas (RF-38)
route('GET', '/api/admin/audit', A, ({ query }) => {
  const like = `%${U.clean(query.q, 40)}%`;
  const rows = all(`SELECT a.id, a.action, a.detail, a.ip, a.created_at, u.name, u.email FROM audit_log a LEFT JOIN users u ON u.id=a.user_id
    WHERE a.action LIKE ? OR a.detail LIKE ? OR u.name LIKE ? ORDER BY a.id DESC LIMIT ?`, like, like, like, Math.min(Number(query.limit) || 100, 300));
  return { entries: rows };
});

route('GET', '/api/admin/metrics', A, () => {
  const series = (name) => all('SELECT value FROM metrics WHERE name=? ORDER BY id DESC LIMIT 2000', name).map((r) => r.value);
  const sum = (arr) => ({ n: arr.length, p50: U.percentile(arr, 50), p95: U.percentile(arr, 95), max: arr.length ? Math.max(...arr) : null });
  const alertsMs = series('alert_ms'), asr = series('asr_ms');
  let rooms = 0, clients = 0;
  for (const r of hub.rooms.values()) { if (r.clients.size) rooms++; clients += r.clients.size; }
  return {
    api: apiStats(), alert_ms: sum(alertsMs), asr_ms: sum(asr),
    targets: { alert_p95_ms: 5000, asr_p95_ms: 3000, api_p95_ms: 500 },
    realtime: { rooms, connections: clients },
    process: { uptime_s: Math.round(process.uptime()), rss_mb: Math.round(process.memoryUsage().rss / 1048576), node: process.version },
  };
});

// ------------------------------------------------------------------ Configuración y retención (RF-39)
route('GET', '/api/admin/settings', A, () => ({
  settings: settings(),
  integrations: [
    ...(require('./oauth').status().google ? [{ id: 'google', name: 'Entrar con Google', configured: true, note: 'Los estudiantes pueden ingresar con su cuenta de Google.' }] : []),
    ...(require('./oauth').status().microsoft ? [{ id: 'microsoft', name: 'Entrar con Microsoft', configured: true, note: 'Los estudiantes pueden ingresar con su cuenta de Microsoft.' }] : []),
    { id: 'asr', name: 'Reconocimiento de voz del navegador (Web Speech API)', configured: true, note: 'Se ejecuta en el navegador del docente (Chrome o Edge).' },
    { id: 'tts', name: 'Lectura en voz alta del navegador (SpeechSynthesis)', configured: true, note: 'Se ejecuta en el equipo designado por el docente.' },
  ],
  db: { engine: 'SQLite (node:sqlite)', path: DB_PATH.replace(/^.*\/data\//, 'data/') },
}));

route('PUT', '/api/admin/settings', A, ({ user, body, ip }) => {
  const clean = {};
  if (body.institution !== undefined) clean.institution = U.str(body.institution, 'La institución', 3, 120);
  if (body.allow_signup !== undefined) clean.allow_signup = body.allow_signup ? '1' : '0';
  if (body.demo_accounts !== undefined) clean.demo_accounts = body.demo_accounts ? '1' : '0';
  if (body.guest_default !== undefined) clean.guest_default = U.oneOf(body.guest_default, ['abierto', 'sala_espera', 'cerrado'], 'La política de invitados');
  if (body.retention_days !== undefined) clean.retention_days = String(U.int(Number(body.retention_days), 'Los días de conservación', 1, 3650));
  if (body.question_max !== undefined) clean.question_max = String(U.int(Number(body.question_max), 'El máximo de caracteres', 50, 1000));
  if (body.question_interval_s !== undefined) clean.question_interval_s = String(U.int(Number(body.question_interval_s), 'El intervalo', 0, 120));
  for (const [k, v] of Object.entries(clean)) run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, v);
  audit(user.id, 'admin.configuracion', Object.keys(clean).join(', '), ip);
  return { settings: settings() };
});

function runRetention(actorId) {
  const days = Number(settings().retention_days) || 365;
  const limit = Date.now() - days * 86400e3;
  const old = all("SELECT id,title FROM classes WHERE status='finalizada' AND ended_at IS NOT NULL AND ended_at<?", limit);
  const C = require('../lib/ctx');
  const detail = [];
  for (const c of old) { detail.push(C.deletionSummary(C.getClass(c.id))); run('DELETE FROM classes WHERE id=?', c.id); } // las tablas hijas se eliminan en cascada
  run("DELETE FROM users WHERE role='invitado' AND id NOT IN (SELECT user_id FROM participants)");
  audit(actorId, 'retencion.ejecutada', `${old.length} clases con más de ${days} días${detail.length ? ': ' + detail.join(' | ').slice(0, 1500) : ''}`);
  return { deleted: old.length, days };
}
route('POST', '/api/admin/retention/run', A, ({ user }) => runRetention(user.id));
setInterval(() => { try { runRetention(null); } catch (e) { console.error('[retención]', e.message); } }, 24 * 3600e3).unref();
