'use strict';
// Funciones compartidas por las rutas: vistas de datos, control de acceso y analítica.
const { all, get, run } = require('./db');
const { forbidden, notFound } = require('./util');
const { keywords, ideas } = require('./nlp');
const { hub } = require('./hub');

const CLASS_SQL = `SELECT c.*, co.name course_name, co.vocab vocab, u.name teacher_name
  FROM classes c JOIN courses co ON co.id=c.course_id JOIN users u ON u.id=c.teacher_id`;

const LIVE_STATES = ['en_espera', 'en_vivo', 'pausada'];

function getClass(id) {
  const c = get(`${CLASS_SQL} WHERE c.id=?`, Number(id));
  if (!c) throw notFound('No se encontró la clase.');
  return c;
}
function classByCode(code) {
  const norm = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (norm.length < 4) return null;
  return all(`${CLASS_SQL}`).find((c) => c.code.replace(/[^A-Z0-9]/g, '') === norm) || null;
}

const publicUser = (u) => u && ({ id: u.id, name: u.name, alias: u.alias, email: u.email, role: u.role, prefs: JSON.parse(u.prefs || '{}') });
const shownName = (u) => u.alias || u.name;

function classView(c, user) {
  const v = {
    id: c.id, title: c.title, course_id: c.course_id, course: c.course_name, teacher: c.teacher_name, code: c.code,
    status: c.status, guests: c.guests, scheduled_at: c.scheduled_at, created_at: c.created_at, started_at: c.started_at,
    ended_at: c.ended_at, published: c.published, published_at: c.published_at, summary_status: c.summary_status,
    archived: !!c.archived, suspended: !!c.suspended,
  };
  if (c.suspended && user && (user.role === 'admin' || user.id === c.teacher_id)) v.suspend_reason = c.suspend_reason;
  if (user && user.id === c.teacher_id) { v.vocab = c.vocab; v.tts_device = c.tts_device; }
  return v;
}

// Calcula qué puede hacer el usuario en la clase.
// 'teacher' = docente propietario · 'live' = participante admitido durante la clase
// 'history' = lector de contenido publicado · 'waiting' = en sala de espera
function accessOf(user, cls) {
  if (user.role === 'docente' && cls.teacher_id === user.id) return { mode: 'teacher' };
  if (user.role === 'admin') return { mode: 'admin' };
  if (cls.suspended || cls.archived) return { mode: 'none' };
  const p = get('SELECT * FROM participants WHERE class_id=? AND user_id=?', cls.id, user.id);
  if (p && p.status === 'waiting') return { mode: 'waiting', part: p };
  if (p && p.status === 'admitted') {
    if (cls.status !== 'finalizada') return { mode: 'live', part: p };
    if (cls.published !== 'ninguno') return { mode: 'history', part: p };
    return { mode: 'closed', part: p };
  }
  if (cls.published !== 'ninguno' && user.role === 'estudiante') {
    const member = get(`SELECT 1 x FROM participants p JOIN classes c2 ON c2.id=p.class_id
      WHERE p.user_id=? AND p.status='admitted' AND c2.course_id=?`, user.id, cls.course_id);
    if (member) return { mode: 'history' };
  }
  return { mode: 'none' };
}
function requireActive(cls) {
  if (cls.suspended) throw forbidden('El administrador suspendió esta clase. Revisa el motivo en su ficha.');
  if (cls.archived) throw forbidden('La clase está archivada. Restáurala para continuar.');
}
function requireTeacher(user, cls) {
  if (!(user.role === 'docente' && cls.teacher_id === user.id)) throw forbidden('Solo el docente de la clase puede hacer esto.');
}
function requireLive(user, cls) {
  const a = accessOf(user, cls);
  if (a.mode !== 'live' && a.mode !== 'teacher') throw forbidden('Necesitas estar admitido en la clase para hacer esto.');
  return a;
}
// Puede leer el texto de la clase (transcripción) ahora mismo
function canReadTranscript(user, cls) {
  const a = accessOf(user, cls);
  if (a.mode === 'teacher' || a.mode === 'live') return true;
  if (a.mode === 'history') return cls.published === 'completo';
  return false;
}
function canReadSummary(user, cls) {
  const a = accessOf(user, cls);
  if (a.mode === 'teacher' || a.mode === 'live') return true;
  return a.mode === 'history' && cls.published !== 'ninguno';
}

// «low»: el reconocedor tuvo poca seguridad en toda la frase (la confianza de Web Speech es por frase, no por palabra)
const LOW_CONF = 0.8;
const segView = (s) => ({ id: s.id, seq: s.seq, text: s.text, t_ms: s.t_ms, created_at: s.created_at, edited: !!s.edited, low: !s.edited && s.conf != null && s.conf > 0 && s.conf < LOW_CONF });

function admittedCount(classId) {
  return get("SELECT COUNT(*) n FROM participants WHERE class_id=? AND status='admitted'", classId).n;
}

const insightsCache = new Map();
function insights(cls, force) {
  const hit = insightsCache.get(cls.id);
  const segs = all('SELECT id,seq,text FROM segments WHERE class_id=? ORDER BY seq', cls.id);
  if (!force && hit && hit.n === segs.length) return hit.v;
  const kws = keywords(segs, cls.vocab, 10);
  const v = { keywords: kws.map(({ term, count }) => ({ term, count })), ideas: ideas(segs, kws), segments: segs.length };
  insightsCache.set(cls.id, { n: segs.length, v });
  return v;
}

// --- Pulso de comprensión -------------------------------------------------
const WINDOW_MS = 120e3;
function pulseSummary(classId) {
  const now = Date.now();
  const rows = all(`SELECT user_id, kind, MAX(created_at) at FROM pulse_events
    WHERE class_id=? AND created_at>=? GROUP BY user_id, kind`, classId, now - WINDOW_MS);
  // última señal de cada persona dentro de la ventana
  const last = new Map();
  for (const r of rows) { const p = last.get(r.user_id); if (!p || r.at > p.at) last.set(r.user_id, r); }
  const c = { perdi: 0, despacio: 0, repite: 0, entendi: 0 };
  for (const r of last.values()) c[r.kind]++;
  const total = c.perdi + c.despacio + c.repite + c.entendi;
  const lost = c.perdi + c.repite + c.despacio;
  const admitted = admittedCount(classId);
  return { counts: c, total, lost, admitted, clarity: total ? Math.round((100 * c.entendi) / total) : null, window_s: WINDOW_MS / 1000 };
}

function pulseReport(cls, withText) {
  const start = cls.started_at || cls.created_at;
  const end = cls.ended_at || Date.now();
  const minutes = Math.max(1, Math.ceil((end - start) / 60e3));
  const buckets = Array.from({ length: minutes }, (_, i) => ({ minute: i, lost: 0, ok: 0 }));
  const ev = all('SELECT kind,t_ms,user_id FROM pulse_events WHERE class_id=?', cls.id);
  let lostN = 0, okN = 0;
  for (const e of ev) {
    const b = buckets[Math.min(minutes - 1, Math.floor(e.t_ms / 60e3))];
    if (!b) continue;
    if (e.kind === 'entendi') { b.ok++; okN++; } else { b.lost++; lostN++; }
  }
  const moments = all('SELECT * FROM confusion_moments WHERE class_id=? ORDER BY t_ms', cls.id).map((m) => {
    const seg = m.segment_id ? get('SELECT id,seq,text,t_ms FROM segments WHERE id=?', m.segment_id) : null;
    return { id: m.id, t_ms: m.t_ms, students: m.students, signals: m.signals, segment_id: m.segment_id, text: withText && seg ? seg.text : null, seq: seg?.seq };
  });
  const students = admittedCount(cls.id);
  const total = lostN + okN;
  return {
    minutes: buckets, moments, totals: { lost: lostN, ok: okN, students, clarity: total ? Math.round((100 * okN) / total) : null },
    max: Math.max(1, ...buckets.map((b) => Math.max(b.lost, b.ok))),
  };
}

function onlineCount(classId) { return hub.count(classId); }

function deletionSummary(c) {
  const n = (sql) => get(sql, c.id).n;
  return `«${c.title}» (${c.course_name}) · docente ${c.teacher_name} · código ${c.code} · ` +
    `${n('SELECT COUNT(*) n FROM segments WHERE class_id=?')} fragmentos de transcripción, ` +
    `${n('SELECT COUNT(*) n FROM questions WHERE class_id=?')} preguntas, ` +
    `${n("SELECT COUNT(*) n FROM participants WHERE class_id=? AND status='admitted'")} estudiantes admitidos, ` +
    `${n('SELECT COUNT(*) n FROM notes WHERE class_id=?')} notas, ${n('SELECT COUNT(*) n FROM materials WHERE class_id=?')} materiales`;
}
module.exports = { deletionSummary, requireActive, CLASS_SQL, LIVE_STATES, getClass, classByCode, publicUser, shownName, classView, accessOf, requireTeacher, requireLive, canReadTranscript, canReadSummary, segView, admittedCount, insights, pulseSummary, pulseReport, onlineCount, insightsCache };
