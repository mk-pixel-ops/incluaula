'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { hashPasswordSync, token } = require('./util');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'incluaula.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 4000;');

const cache = new Map();
const stmt = (sql) => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; };
const all = (sql, ...p) => stmt(sql).all(...p);
const get = (sql, ...p) => stmt(sql).get(...p);
const run = (sql, ...p) => stmt(sql).run(...p);
function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, alias TEXT, email TEXT UNIQUE, pass_hash TEXT,
  role TEXT NOT NULL CHECK(role IN('admin','docente','estudiante','invitado')),
  active INTEGER NOT NULL DEFAULT 1, prefs TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL, last_login INTEGER);
CREATE TABLE IF NOT EXISTS sessions(
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reset_tokens(
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS courses(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vocab TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS classes(
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL, code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'programada' CHECK(status IN('borrador','programada','en_espera','en_vivo','pausada','finalizada')),
  guests TEXT NOT NULL DEFAULT 'sala_espera' CHECK(guests IN('abierto','sala_espera','cerrado')),
  scheduled_at INTEGER, created_at INTEGER NOT NULL, started_at INTEGER, ended_at INTEGER,
  published TEXT NOT NULL DEFAULT 'ninguno' CHECK(published IN('ninguno','resumen','completo')), published_at INTEGER,
  summary TEXT NOT NULL DEFAULT '', summary_status TEXT NOT NULL DEFAULT 'sin_generar',
  tts_device TEXT, seq INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS participants(
  id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN('waiting','admitted','rejected','removed')),
  captioner INTEGER NOT NULL DEFAULT 0, joined_at INTEGER NOT NULL, UNIQUE(class_id, user_id));
CREATE TABLE IF NOT EXISTS segments(
  id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, text TEXT NOT NULL, original_text TEXT, t_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, edited INTEGER NOT NULL DEFAULT 0, UNIQUE(class_id, seq));
CREATE TABLE IF NOT EXISTS alert_rules(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL, terms TEXT NOT NULL, fuzzy INTEGER NOT NULL DEFAULT 1,
  cooldown INTEGER NOT NULL DEFAULT 45, active INTEGER NOT NULL DEFAULT 1, vibrate INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, last_fired INTEGER NOT NULL DEFAULT 0, last_term TEXT);
CREATE TABLE IF NOT EXISTS alerts(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rule_id INTEGER REFERENCES alert_rules(id) ON DELETE SET NULL,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  segment_id INTEGER NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
  label TEXT NOT NULL, matched TEXT NOT NULL, context TEXT NOT NULL, ms INTEGER NOT NULL, me INTEGER NOT NULL,
  created_at INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0, bookmarked INTEGER NOT NULL DEFAULT 0,
  UNIQUE(rule_id, segment_id));
CREATE TABLE IF NOT EXISTS questions(
  id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, segment_id INTEGER REFERENCES segments(id) ON DELETE SET NULL,
  text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'recibido' CHECK(status IN('recibido','atendido','respondido','cerrado')),
  answer TEXT, shared INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, answered_at INTEGER);
CREATE TABLE IF NOT EXISTS clarifications(
  id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, text TEXT,
  segment_id INTEGER, created_at INTEGER NOT NULL, resolved INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS turns(
  id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN('palabra','escrito')), text TEXT, anonymous INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'solicitado' CHECK(status IN('solicitado','asignado','finalizado','cancelado','leido','publicado')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS activities(
  id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN('abierta','multiple','encuesta','comprension')),
  prompt TEXT NOT NULL, options TEXT NOT NULL DEFAULT '[]', correct INTEGER,
  status TEXT NOT NULL DEFAULT 'abierta' CHECK(status IN('abierta','cerrada')),
  closes_at INTEGER, shared INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS activity_responses(
  id INTEGER PRIMARY KEY, activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, answer TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(activity_id, user_id));
CREATE TABLE IF NOT EXISTS pulse_events(
  id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN('perdi','despacio','repite','entendi')),
  segment_id INTEGER, t_ms INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS confusion_moments(
  id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  segment_id INTEGER REFERENCES segments(id) ON DELETE SET NULL, t_ms INTEGER NOT NULL, signals INTEGER NOT NULL,
  students INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS notes(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE, segment_id INTEGER REFERENCES segments(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK(kind IN('nota','marcador')), text TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS materials(
  id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  title TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN('enlace','archivo')), url TEXT, filename TEXT, mime TEXT, size INTEGER, data BLOB,
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log(
  id INTEGER PRIMARY KEY, user_id INTEGER, action TEXT NOT NULL, detail TEXT, ip TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS metrics(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, value REAL NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_seg_class ON segments(class_id, seq);
CREATE INDEX IF NOT EXISTS ix_part_user ON participants(user_id);
CREATE INDEX IF NOT EXISTS ix_alert_user ON alerts(user_id, created_at);
CREATE TABLE IF NOT EXISTS phrase_marks(
  id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  segment_id INTEGER NOT NULL REFERENCES segments(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN('no_entendi','importante','examen')), created_at INTEGER NOT NULL, UNIQUE(segment_id,user_id,kind));
CREATE TABLE IF NOT EXISTS glossary(
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  term TEXT NOT NULL, definition TEXT NOT NULL DEFAULT '', UNIQUE(course_id, term));
CREATE INDEX IF NOT EXISTS ix_marks_class ON phrase_marks(class_id, kind);
CREATE INDEX IF NOT EXISTS ix_pulse_class ON pulse_events(class_id, created_at);
CREATE INDEX IF NOT EXISTS ix_q_class ON questions(class_id);
CREATE INDEX IF NOT EXISTS ix_audit ON audit_log(created_at);
`;
db.exec(SCHEMA);

const DEFAULT_SETTINGS = {
  institution: 'Universidad Tecnológica del Perú · Sede Ica',
  allow_signup: '1',
  guest_default: 'sala_espera',
  retention_days: '365',
  question_max: '500',
  question_interval_s: '10',
  demo_accounts: '0',
};
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) run('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)', k, v);
const setting = (k) => get('SELECT value FROM settings WHERE key=?', k)?.value;
const settings = () => Object.fromEntries(all('SELECT key,value FROM settings').map((r) => [r.key, r.value]));

function audit(userId, action, detail = '', ip = '') {
  run('INSERT INTO audit_log(user_id,action,detail,ip,created_at) VALUES(?,?,?,?,?)', userId ?? null, action, String(detail).slice(0, 300), ip, Date.now());
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode() {
  for (;;) {
    const bytes = require('node:crypto').randomBytes(6);
    let c = '';
    for (const b of bytes) c += CODE_ALPHABET[b % CODE_ALPHABET.length];
    c = c.slice(0, 3) + '-' + c.slice(3);
    if (!get('SELECT 1 FROM classes WHERE code=?', c)) return c;
  }
}

// ---------------------------------------------------------------------------
// Datos de demostración (solo si la base está vacía)
// ---------------------------------------------------------------------------
const LECTURE = [
  'Buenas noches a todos, hoy vamos a trabajar el tema de requisitos de software y cómo se convierten en el acuerdo entre el equipo y el cliente.',
  'Un requisito es una condición o una capacidad que el sistema debe cumplir para resolver un problema real de los usuarios.',
  'Existen dos grandes familias de requisitos, los requisitos funcionales y los requisitos no funcionales.',
  'Los requisitos funcionales describen lo que el sistema hace, por ejemplo registrar una venta o enviar una notificación al estudiante.',
  'Los requisitos no funcionales describen cómo lo hace, es decir, el rendimiento, la seguridad, la usabilidad y la disponibilidad.',
  'Camila, recuerda que el examen parcial incluye la clasificación de requisitos con ejemplos propios, no solo definiciones.',
  'Para obtener requisitos tenemos varias técnicas de elicitación, como entrevistas, observación directa, encuestas y talleres con los interesados.',
  'La entrevista es la técnica más usada, pero depende mucho de las preguntas que preparemos y de escuchar sin interrumpir.',
  'Un error frecuente es aceptar requisitos ambiguos, como decir que el sistema debe ser rápido, sin indicar cuántos segundos.',
  'Un buen requisito es claro, medible, verificable y tiene un responsable que lo puede validar.',
  'Ahora pasamos a las historias de usuario, que se escriben con el formato: como rol quiero acción para obtener un beneficio.',
  'Por ejemplo, como estudiante quiero recibir una alerta cuando mencionen mi nombre para no perder una indicación importante.',
  'Cada historia debe tener criterios de aceptación, que son las condiciones que el cliente usa para decir que está terminada.',
  'Mateo, ¿puedes comentar qué criterio de aceptación pondrías para la historia de la alerta?',
  'Muy bien, el tiempo de entrega de la alerta y la forma de mostrarla son criterios que se pueden comprobar.',
  'La trazabilidad nos permite seguir un requisito desde su origen hasta las pruebas que lo validan.',
  'Una matriz de trazabilidad relaciona cada requisito con su historia de usuario, su caso de uso y su caso de prueba.',
  'Si cambia un requisito, la trazabilidad nos dice qué diseño, qué código y qué pruebas se ven afectados.',
  'Recuerden que gestionar cambios no es prohibirlos, es decidir con información cuál es el costo y el impacto.',
  'Ahora hagan una pausa de cinco minutos y en parejas clasifiquen los requisitos que aparecen en la hoja.',
  'Volvemos. Veamos cómo se priorizan los requisitos con la técnica MoSCoW: debe, debería, podría y no tendrá.',
  'Lo que debe estar sí o sí en la primera versión es el producto mínimo viable, que ya entrega valor al usuario.',
  'Los requisitos que no tienen prioridad suficiente quedan en el backlog hasta que haya tiempo y presupuesto.',
  'La validación consiste en confirmar con el cliente que estamos construyendo lo correcto, y la verificación, que lo construimos bien.',
  'Diferenciar validación de verificación suele aparecer en las preguntas del examen, así que presten atención.',
  'Para la próxima clase traigan una lista de diez requisitos de un sistema que usen todos los días, por ejemplo una aplicación de transporte.',
  'Valeria, ¿tienes alguna duda sobre cómo clasificar los requisitos de seguridad?',
  'Los requisitos de seguridad son no funcionales, pero pueden originar funciones específicas como el cambio de contraseña.',
  'Perfecto, eso es todo por hoy. Subiré el resumen y la presentación a la plataforma.',
];

function seed() {
  if (get('SELECT COUNT(*) n FROM users').n > 0) return;
  const now = Date.now();
  const mk = (name, email, pw, role) => Number(run('INSERT INTO users(name,email,pass_hash,role,created_at) VALUES(?,?,?,?,?)', name, email, hashPasswordSync(pw), role, now).lastInsertRowid);
  mk('Administración IncluAula', 'admin@incluaula.edu.pe', 'Admin123!', 'admin');
  const teacher = mk('Prof. Jean Pierre', 'docente@incluaula.edu.pe', 'Docente123!', 'docente');
  const s1 = mk('Camila Torres', 'estudiante@incluaula.edu.pe', 'Estudiante123!', 'estudiante');
  const s2 = mk('Mateo Quispe', 'mateo@incluaula.edu.pe', 'Estudiante123!', 'estudiante');
  const s3 = mk('Valeria Rojas', 'valeria@incluaula.edu.pe', 'Estudiante123!', 'estudiante');
  const s4 = mk('Luis Paredes', 'luis@incluaula.edu.pe', 'Estudiante123!', 'estudiante');
  const s5 = mk('Sofía Huamán', 'sofia@incluaula.edu.pe', 'Estudiante123!', 'estudiante');
  const students = [s1, s2, s3, s4, s5];

  const course = Number(run('INSERT INTO courses(name,teacher_id,vocab,created_at) VALUES(?,?,?,?)', 'Ingeniería de Software II', teacher, 'requisitos, trazabilidad, elicitación, backlog, MoSCoW, historia de usuario', now).lastInsertRowid);

  // Clase finalizada y publicada (para historial y mapa de comprensión)
  const start = now - 3 * 86400e3;
  const cid = Number(run(`INSERT INTO classes(course_id,teacher_id,title,code,status,guests,created_at,started_at,ended_at,published,published_at,seq)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, course, teacher, 'Introducción a los requisitos de software', newCode(), 'finalizada', 'sala_espera', start - 3600e3, start, start + 14 * 60e3, 'completo', start + 16 * 60e3, LECTURE.length).lastInsertRowid);
  const segIds = [];
  LECTURE.forEach((t, i) => {
    const r = run('INSERT INTO segments(class_id,seq,text,original_text,t_ms,created_at) VALUES(?,?,?,?,?,?)', cid, i + 1, t, t, Math.round(i * 29e3 + 4e3), start + Math.round(i * 29e3 + 4e3));
    segIds.push(Number(r.lastInsertRowid));
  });
  for (const u of students) run('INSERT INTO participants(class_id,user_id,status,joined_at) VALUES(?,?,?,?)', cid, u, 'admitted', start);
  const P = (u, kind, segIdx) => run('INSERT INTO pulse_events(class_id,user_id,kind,segment_id,t_ms,created_at) VALUES(?,?,?,?,?,?)', cid, u, kind, segIds[segIdx], Math.round(segIdx * 29e3 + 9e3), start + Math.round(segIdx * 29e3 + 9e3));
  [[s2, 'perdi', 8], [s3, 'repite', 8], [s4, 'perdi', 9], [s1, 'entendi', 4], [s5, 'entendi', 4], [s2, 'entendi', 11],
   [s3, 'perdi', 16], [s4, 'perdi', 16], [s5, 'repite', 17], [s2, 'despacio', 17], [s1, 'entendi', 14],
   [s1, 'perdi', 23], [s2, 'perdi', 23], [s3, 'repite', 23], [s5, 'perdi', 24], [s4, 'entendi', 20], [s1, 'entendi', 27], [s3, 'entendi', 27], [s5, 'entendi', 27]]
    .forEach(([u, k, i]) => P(u, k, i));
  [[8, 3], [16, 4], [23, 4]].forEach(([i, n]) => run('INSERT INTO confusion_moments(class_id,segment_id,t_ms,signals,students,created_at) VALUES(?,?,?,?,?,?)', cid, segIds[i], Math.round(i * 29e3 + 9e3), n + 1, n, start + i * 29e3));
  // Resumen generado y revisado
  const { keywords, ideas } = require('./nlp');
  const segs = all('SELECT * FROM segments WHERE class_id=? ORDER BY seq', cid);
  const kws = keywords(segs, 'requisitos, trazabilidad, elicitación, backlog, MoSCoW, historia de usuario');
  const sum = { auto: true, generated_at: start + 15 * 60e3, ideas: ideas(segs, kws, 6).map((x) => ({ segment_id: x.segment_id, text: x.text })) };
  run("UPDATE classes SET summary=?, summary_status='revisado' WHERE id=?", JSON.stringify(sum), cid);
  run('INSERT INTO notes(user_id,class_id,segment_id,kind,text,created_at) VALUES(?,?,?,?,?,?)', s1, cid, segIds[23], 'nota', 'Repasar diferencia entre validación y verificación (sale en el examen).', start + 20 * 60e3);
  run('INSERT INTO materials(class_id,title,kind,url,created_at) VALUES(?,?,?,?,?)', cid, 'Guía de elicitación de requisitos (enlace de apoyo)', 'enlace', 'https://es.wikipedia.org/wiki/Ingenier%C3%ADa_de_requisitos', start);
  const act = Number(run("INSERT INTO activities(class_id,kind,prompt,options,correct,status,shared,created_at) VALUES(?,?,?,?,?,?,?,?)", cid, 'multiple', '¿Cuál de estos es un requisito no funcional?', JSON.stringify(['Registrar una venta', 'El sistema responde en menos de 3 segundos', 'Enviar una notificación', 'Cambiar la contraseña']), 1, 'cerrada', 1, start + 5 * 60e3).lastInsertRowid);
  [[s1, '1'], [s2, '1'], [s3, '1'], [s4, '3'], [s5, '1']].forEach(([u, a]) => run('INSERT INTO activity_responses(activity_id,user_id,answer,created_at) VALUES(?,?,?,?)', act, u, a, start + 6 * 60e3));
  run('INSERT INTO alert_rules(user_id,label,terms,fuzzy,cooldown,active,vibrate,created_at) VALUES(?,?,?,?,?,?,?,?)', s1, 'Mi nombre', JSON.stringify(['Camila', 'Cami']), 1, 45, 1, 1, now);
  run('INSERT INTO alert_rules(user_id,label,terms,fuzzy,cooldown,active,vibrate,created_at) VALUES(?,?,?,?,?,?,?,?)', s1, 'Examen y tareas', JSON.stringify(['examen', 'tarea', 'práctica calificada']), 1, 45, 1, 0, now);
  run('INSERT INTO alert_rules(user_id,label,terms,fuzzy,cooldown,active,vibrate,created_at) VALUES(?,?,?,?,?,?,?,?)', s2, 'Mi nombre', JSON.stringify(['Mateo']), 1, 45, 1, 1, now);

  // Clase programada para probar el flujo en vivo
  run(`INSERT INTO classes(course_id,teacher_id,title,code,status,guests,created_at) VALUES(?,?,?,?,?,?,?)`, course, teacher, 'Casos de uso y actores del sistema', 'DEM-026', 'programada', 'sala_espera', now);
  run("UPDATE classes SET approve=1 WHERE code='DEM-026'");
  audit(null, 'sistema.seed', 'Datos de demostración creados');
}
try { db.exec('ALTER TABLE segments ADD COLUMN conf REAL'); } catch { /* ya existe */ }
for (const col of ['archived INTEGER NOT NULL DEFAULT 0', 'suspended INTEGER NOT NULL DEFAULT 0', 'suspend_reason TEXT']) { try { db.exec('ALTER TABLE classes ADD COLUMN ' + col); } catch { /* ya existe */ } }
try { db.exec('ALTER TABLE classes ADD COLUMN approve INTEGER NOT NULL DEFAULT 0'); db.exec("UPDATE classes SET approve=1 WHERE code='DEM-026'"); } catch { /* la columna ya existe */ }
seed();

// Limpieza de sesiones y tokens vencidos
function purgeExpired() {
  const now = Date.now();
  run('DELETE FROM sessions WHERE expires_at < ?', now);
  run('DELETE FROM reset_tokens WHERE expires_at < ?', now);
  run("DELETE FROM metrics WHERE created_at < ?", now - 14 * 86400e3);
}

// --- Seguridad de accesos, SLA y soporte (v1.6) ---
for (const col of ['failed_logins INTEGER NOT NULL DEFAULT 0', 'locked_at INTEGER', 'lock_reason TEXT']) { try { db.exec('ALTER TABLE users ADD COLUMN ' + col); } catch { /* ya existe */ } }
db.exec(`
CREATE TABLE IF NOT EXISTS login_log(
  id INTEGER PRIMARY KEY, user_id INTEGER, email TEXT NOT NULL, ok INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '',
  ip TEXT, agent TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_login_log ON login_log(created_at);
CREATE TABLE IF NOT EXISTS sla_events(
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN('incumplido','recuperado')), indicator TEXT NOT NULL,
  value REAL, target REAL, detail TEXT NOT NULL DEFAULT '', notified TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS support_tickets(
  id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, kind TEXT NOT NULL DEFAULT 'incidente',
  subject TEXT NOT NULL, detail TEXT NOT NULL, jira_key TEXT, jira_url TEXT, status TEXT NOT NULL DEFAULT 'registrado', created_at INTEGER NOT NULL);
`);

purgeExpired();
setInterval(purgeExpired, 3600e3).unref();

module.exports = { db, all, get, run, tx, audit, setting, settings, newCode, DB_PATH, LECTURE };
