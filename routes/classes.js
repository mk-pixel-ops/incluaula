'use strict';
const { route, STREAM } = require('../lib/app');
const { all, get, run, tx, audit, setting } = require('../lib/db');
const U = require('../lib/util');
const C = require('../lib/ctx');
const { hub } = require('../lib/hub');
const { matchTerms, contextOf } = require('../lib/alerts');
const { strip } = require('../lib/nlp');
const { newCode } = require('../lib/db');

const TRANSITIONS = {
  borrador: ['programada', 'en_espera'],
  programada: ['en_espera', 'en_vivo', 'borrador'],
  en_espera: ['en_vivo', 'finalizada'],
  en_vivo: ['pausada', 'finalizada'],
  pausada: ['en_vivo', 'finalizada'],
  finalizada: [],
};

// ------------------------------------------------------------------ Listado y creación
route('GET', '/api/classes', ({ user }) => {
  let rows;
  if (user.role === 'docente') rows = all(`${C.CLASS_SQL} WHERE c.teacher_id=? ORDER BY COALESCE(c.started_at,c.scheduled_at,c.created_at) DESC`, user.id);
  else if (user.role === 'admin') rows = all(`${C.CLASS_SQL} ORDER BY c.created_at DESC LIMIT 200`);
  else {
    rows = all(`${C.CLASS_SQL} LEFT JOIN participants p ON p.class_id=c.id AND p.user_id=?
      WHERE c.archived=0 AND c.suspended=0 AND (p.status IN('admitted','waiting')
      OR (c.published!='ninguno' AND ?='estudiante' AND c.course_id IN
        (SELECT c2.course_id FROM participants p2 JOIN classes c2 ON c2.id=p2.class_id WHERE p2.user_id=? AND p2.status='admitted')))
      ORDER BY COALESCE(c.started_at,c.created_at) DESC`, user.id, user.role, user.id);
  }
  return {
    classes: rows.map((c) => ({
      ...C.classView(c, user),
      segments: get('SELECT COUNT(*) n FROM segments WHERE class_id=?', c.id).n,
      students: C.admittedCount(c.id),
      access: user.role === 'admin' ? 'admin' : C.accessOf(user, c).mode,
    })),
  };
});

route('GET', '/api/courses', { roles: ['docente'] }, ({ user }) => ({ courses: all('SELECT * FROM courses WHERE teacher_id=? ORDER BY name', user.id) }));

route('POST', '/api/classes', { roles: ['docente'] }, ({ user, body, ip }) => {
  const title = U.str(body.title, 'El título de la clase', 3, 120);
  const guests = U.oneOf(body.guests || setting('guest_default'), ['abierto', 'sala_espera', 'cerrado'], 'La política de invitados');
  const status = U.oneOf(body.status || 'programada', ['borrador', 'programada'], 'El estado');
  const vocab = U.clean(body.vocab, 600);
  let course;
  if (body.course_id) {
    course = get('SELECT * FROM courses WHERE id=? AND teacher_id=?', Number(body.course_id), user.id);
    if (!course) throw U.notFound('El curso no existe.');
    if (body.vocab !== undefined) run('UPDATE courses SET vocab=? WHERE id=?', vocab, course.id);
  } else {
    const name = U.str(body.course_name, 'El nombre del curso', 3, 100);
    const id = Number(run('INSERT INTO courses(name,teacher_id,vocab,created_at) VALUES(?,?,?,?)', name, user.id, vocab, Date.now()).lastInsertRowid);
    course = get('SELECT * FROM courses WHERE id=?', id);
  }
  const scheduled = body.scheduled_at ? U.int(Number(body.scheduled_at), 'La fecha', 1, 9e15) : null;
  const id = Number(run(`INSERT INTO classes(course_id,teacher_id,title,code,status,guests,scheduled_at,created_at,approve) VALUES(?,?,?,?,?,?,?,?,?)`,
    course.id, user.id, title, newCode(), status, guests, scheduled, Date.now(), body.approve ? 1 : 0).lastInsertRowid);
  audit(user.id, 'clase.creada', `#${id}`, ip);
  return { class: C.classView(C.getClass(id), user) }; // crear la clase no activa el micrófono (RN-03)
});

route('POST', '/api/classes/join', ({ user, body }) => {
  if (user.role === 'admin' || user.role === 'docente') throw U.forbidden('Entra con una cuenta de estudiante para unirte a una clase.');
  const rl = U.hit(`join:${user.id}`, 20, 10 * 60e3);
  if (!rl.ok) throw new U.HttpError(429, 'Demasiados intentos. Espera unos minutos.');
  const cls = C.classByCode(body.code);
  if (!cls || cls.archived) throw U.notFound('No encontramos una clase con ese código. Revísalo e inténtalo otra vez.');
  if (cls.suspended) throw U.forbidden('Esta clase está suspendida temporalmente por el administrador.');
  if (cls.status === 'borrador') throw U.bad('Esta clase todavía no está abierta.');
  const existing = get('SELECT * FROM participants WHERE class_id=? AND user_id=?', cls.id, user.id);
  if (existing && ['rejected', 'removed'].includes(existing.status)) throw U.forbidden('El docente no admitió tu ingreso a esta clase.');
  if (cls.status === 'finalizada') {
    if (C.accessOf(user, cls).mode === 'history') return { class: C.classView(cls, user), status: 'history' };
    throw U.bad('Esta clase ya finalizó y su contenido no está publicado.');
  }
  if (existing) return { class: C.classView(cls, user), status: existing.status };
  if (user.role === 'invitado' && cls.guests === 'cerrado') throw U.forbidden('Esta clase solo admite personas con cuenta.');
  const needsOk = (user.role === 'invitado' && cls.guests === 'sala_espera') || (cls.approve && user.role === 'estudiante');
  const status = needsOk ? 'waiting' : 'admitted';
  run('INSERT INTO participants(class_id,user_id,status,joined_at) VALUES(?,?,?,?)', cls.id, user.id, status, Date.now());
  hub.emit(cls.id, 'participants', { changed: true }, 'teacher');
  return { class: C.classView(cls, user), status };
});

route('GET', '/api/classes/:id', ({ user, params }) => {
  const cls = C.getClass(params.id);
  const a = C.accessOf(user, cls);
  if (a.mode === 'none') throw U.forbidden('No tienes acceso a esta clase.');
  const v = C.classView(cls, user);
  const out = { class: v, mode: a.mode, part: a.part ? a.part.status : null, captioner: !!(a.part && a.part.captioner), online: C.onlineCount(cls.id) };
  if (a.mode === 'teacher') out.students = C.admittedCount(cls.id);
  return out;
});

// Archivar: la clase sale de las listas y de la vista de los estudiantes, pero no se pierde nada.
route('POST', '/api/classes/:id/archive', { roles: ['docente'] }, ({ user, params, body, ip }) => {
  const cls = C.getClass(params.id); C.requireTeacher(user, cls);
  const on = body.archived !== false;
  if (on && C.LIVE_STATES.includes(cls.status)) throw U.bad('No puedes archivar una clase que está en curso. Finalízala primero.');
  run('UPDATE classes SET archived=? WHERE id=?', on ? 1 : 0, cls.id);
  audit(user.id, on ? 'clase.archivada' : 'clase.restaurada', `#${cls.id} ${cls.title}`, ip);
  hub.emit(cls.id, 'state', { status: on ? 'archivada' : cls.status }, 'all');
  return { class: C.classView(C.getClass(cls.id), user) };
});

// Eliminación definitiva: solo una clase archivada y con correo + contraseña de un administrador.
route('POST', '/api/classes/:id/delete', async ({ user, params, body, ip }) => {
  const cls = C.getClass(params.id);
  if (!(user.role === 'admin' || (user.role === 'docente' && cls.teacher_id === user.id))) throw U.forbidden();
  if (!cls.archived) throw U.bad('Primero archiva la clase. Solo las clases archivadas se pueden eliminar definitivamente.');
  const key = `delauth:${user.id}`;
  const f = U.failCount(key, 15 * 60e3);
  if (f.n >= 5) throw new U.HttpError(429, 'Demasiados intentos fallidos. Espera unos minutos.');
  const email = String((body && body.admin_email) || '').trim().toLowerCase();
  const adm = email ? get("SELECT * FROM users WHERE lower(email)=? AND role='admin' AND active=1", email) : null;
  const ok = await U.verifyPassword(String((body && body.admin_password) || ''), adm ? adm.pass_hash : 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAA');
  if (!adm || !ok) { U.failRecord(key); audit(user.id, 'clase.eliminacion_rechazada', `#${cls.id} ${cls.title}: credenciales de administrador incorrectas`, ip); throw U.bad('El correo o la contraseña del administrador no son correctos.'); }
  U.failClear(key);
  const summary = C.deletionSummary(cls);
  hub.emit(cls.id, 'state', { status: 'eliminada' }, 'all');
  run('DELETE FROM classes WHERE id=?', cls.id);
  audit(user.id, 'clase.eliminada', `${summary} · autorizado por ${adm.email}`, ip);
  return { ok: true };
});

// Direcciones de la red local: permiten dar la clase sin internet (laptop del docente + Wi‑Fi o hotspot)
route('GET', '/api/network', { roles: ['docente'] }, () => {
  const os = require('node:os');
  const urls = [];
  for (const list of Object.values(os.networkInterfaces())) for (const i of list || []) if (i.family === 'IPv4' && !i.internal) urls.push(`http://${i.address}:${process.env.PORT || 3000}`);
  return { urls };
});

// ------------------------------------------------------------------ Estado de la sesión
route('POST', '/api/classes/:id/state', { roles: ['docente'] }, ({ user, params, body, ip }) => {
  const cls = C.getClass(params.id);
  C.requireTeacher(user, cls); C.requireActive(cls);
  const to = U.oneOf(body.status, Object.keys(TRANSITIONS), 'El estado');
  if (!TRANSITIONS[cls.status].includes(to)) throw U.bad(`No se puede pasar de «${cls.status.replace('_', ' ')}» a «${to.replace('_', ' ')}».`);
  const now = Date.now();
  if (to === 'en_vivo' && !cls.started_at) run('UPDATE classes SET started_at=? WHERE id=?', now, cls.id);
  if (to === 'finalizada') run('UPDATE classes SET ended_at=?, tts_device=NULL WHERE id=?', now, cls.id);
  run('UPDATE classes SET status=? WHERE id=?', to, cls.id);
  const fresh = C.getClass(cls.id);
  if (to === 'finalizada') generateSummary(fresh);
  audit(user.id, 'clase.estado', `#${cls.id} ${cls.status}→${to}`, ip);
  hub.emit(cls.id, 'state', { status: to, started_at: fresh.started_at, ended_at: fresh.ended_at }, 'all');
  return { class: C.classView(C.getClass(cls.id), user) };
});

route('POST', '/api/classes/:id/tts-device', { roles: ['docente'] }, ({ user, params, body }) => {
  const cls = C.getClass(params.id); C.requireTeacher(user, cls);
  const id = body.clientId ? U.clean(body.clientId, 40) : null;
  run('UPDATE classes SET tts_device=? WHERE id=?', id, cls.id);
  return { tts_device: id };
});

// ------------------------------------------------------------------ Tiempo real (SSE)
route('GET', '/api/classes/:id/stream', ({ req, res, user, params }) => {
  const cls = C.getClass(params.id);
  const a = C.accessOf(user, cls);
  if (!['teacher', 'live', 'waiting'].includes(a.mode)) throw U.forbidden('No tienes acceso a esta clase.');
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 1500\n\n');
  const client = { res, userId: user.id, teacher: a.mode === 'teacher', admitted: a.mode === 'live' || a.mode === 'teacher' };
  const last = Number(req.headers['last-event-id'] || 0);
  hub.join(cls.id, client, last);
  res.write(`event: hello\ndata: ${JSON.stringify({ admitted: client.admitted, now: Date.now() })}\n\n`);
  hub.emit(cls.id, 'presence', { online: hub.count(cls.id) }, 'teacher');
  req.on('close', () => { hub.leave(cls.id, client); hub.emit(cls.id, 'presence', { online: hub.count(cls.id) }, 'teacher'); });
  return STREAM;
});

// ------------------------------------------------------------------ Participantes y sala de espera
route('GET', '/api/classes/:id/participants', { roles: ['docente'] }, ({ user, params }) => {
  const cls = C.getClass(params.id); C.requireTeacher(user, cls);
  const online = new Set(hub.online(cls.id));
  const rows = all(`SELECT p.id, p.status, p.captioner, p.joined_at, u.id user_id, u.name, u.alias, u.role FROM participants p JOIN users u ON u.id=p.user_id
    WHERE p.class_id=? ORDER BY p.joined_at`, cls.id);
  return { participants: rows.map((r) => ({ id: r.id, status: r.status, name: C.shownName(r), guest: r.role === 'invitado', joined_at: r.joined_at, captioner: !!r.captioner, online: online.has(r.user_id) })) };
});

route('PATCH', '/api/classes/:id/participants/:pid', { roles: ['docente'] }, ({ user, params, body, ip }) => {
  const cls = C.getClass(params.id); C.requireTeacher(user, cls);
  const p = get('SELECT * FROM participants WHERE id=? AND class_id=?', Number(params.pid), cls.id);
  if (!p) throw U.notFound('No se encontró al participante.');
  const action = U.oneOf(body.action, ['admit', 'reject', 'remove', 'captioner_on', 'captioner_off'], 'La acción');
  if (action.startsWith('captioner')) {
    if (p.status !== 'admitted') throw U.bad('Primero admite a la persona.');
    run('UPDATE participants SET captioner=? WHERE id=?', action === 'captioner_on' ? 1 : 0, p.id);
    hub.emit(cls.id, 'participant_status', { status: 'admitted', captioner: action === 'captioner_on' }, { user: p.user_id });
    hub.emit(cls.id, 'participants', { changed: true }, 'teacher');
    audit(user.id, `participante.${action}`, `clase ${cls.id}`, ip);
    return { ok: true };
  }
  const status = { admit: 'admitted', reject: 'rejected', remove: 'removed' }[action];
  run('UPDATE participants SET status=? WHERE id=?', status, p.id);
  hub.setAdmitted(cls.id, p.user_id, status === 'admitted');
  hub.emit(cls.id, 'participant_status', { status }, { user: p.user_id });
  if (status !== 'admitted') hub.kick(cls.id, p.user_id);
  hub.emit(cls.id, 'participants', { changed: true }, 'teacher');
  audit(user.id, `participante.${action}`, `clase ${cls.id}`, ip);
  return { ok: true };
});

// ------------------------------------------------------------------ Transcripción
const ttsGuard = new Map(); // classId -> { norm, until }

function requireCaptioner(user, cls) {
  const a = C.accessOf(user, cls);
  if (a.mode === 'teacher' || (a.mode === 'live' && a.part.captioner)) return a;
  throw U.forbidden('Solo el docente o su apoyo de transcripción pueden enviar texto.');
}
route('POST', '/api/classes/:id/partial', ({ user, params, body }) => {
  const cls = C.getClass(params.id); requireCaptioner(user, cls); C.requireActive(cls);
  if (cls.status !== 'en_vivo') return { ok: false };
  hub.emit(cls.id, 'partial', { text: U.clean(body.text, 600) }, 'all');
  return { ok: true };
});

route('POST', '/api/classes/:id/segments', ({ user, params, body }) => {
  const cls = C.getClass(params.id); requireCaptioner(user, cls);
  if (cls.status !== 'en_vivo') throw U.bad('La clase debe estar en vivo para recibir transcripción.');
  const text = U.str(body.text, 'El texto', 1, 600).replace(/\s+/g, ' ');
  const norm = strip(text);
  const g = ttsGuard.get(cls.id);
  if (g && Date.now() < g.until && norm.length > 6 && (g.norm.includes(norm) || norm.includes(g.norm))) return { ignored: 'tts' };
  const lastSeg = get('SELECT * FROM segments WHERE class_id=? ORDER BY seq DESC LIMIT 1', cls.id);
  if (lastSeg && strip(lastSeg.text) === norm && Date.now() - lastSeg.created_at < 4000) return { duplicate: true, segment: C.segView(lastSeg) };
  const now = Date.now();
  const cf = Number(body.conf); const conf = Number.isFinite(cf) && cf > 0 && cf <= 1 ? cf : null;
  const seg = tx(() => {
    const seq = get('SELECT seq FROM classes WHERE id=?', cls.id).seq + 1;
    run('UPDATE classes SET seq=? WHERE id=?', seq, cls.id);
    const id = Number(run('INSERT INTO segments(class_id,seq,text,original_text,t_ms,created_at,conf) VALUES(?,?,?,?,?,?,?)', cls.id, seq, text, text, now - (cls.started_at || now), now, conf).lastInsertRowid);
    return get('SELECT * FROM segments WHERE id=?', id);
  });
  if (Number.isFinite(Number(body.asr_ms)) && body.asr_ms >= 0 && body.asr_ms < 60000) run('INSERT INTO metrics(name,value,created_at) VALUES(?,?,?)', 'asr_ms', Number(body.asr_ms), now);
  hub.emit(cls.id, 'segment', C.segView(seg), 'all');
  runAlerts(cls, seg);
  scheduleInsights(cls);
  return { segment: C.segView(seg) };
});

route('GET', '/api/classes/:id/segments', ({ user, params, query }) => {
  const cls = C.getClass(params.id);
  if (!C.canReadTranscript(user, cls)) throw U.forbidden('La transcripción de esta clase no está disponible para ti.');
  const after = Math.max(0, Number(query.after) || 0);
  const rows = all('SELECT * FROM segments WHERE class_id=? AND seq>? ORDER BY seq LIMIT 2000', cls.id, after);
  return { segments: rows.map(C.segView), last_seq: cls.seq };
});

route('PATCH', '/api/segments/:id', { roles: ['docente'] }, ({ user, params, body, ip }) => {
  const seg = get('SELECT * FROM segments WHERE id=?', Number(params.id));
  if (!seg) throw U.notFound();
  const cls = C.getClass(seg.class_id); C.requireTeacher(user, cls);
  const text = U.str(body.text, 'El texto', 1, 600);
  run('UPDATE segments SET text=?, edited=1 WHERE id=?', text, seg.id); // se conserva original_text (RN-15)
  C.insightsCache.delete(cls.id);
  hub.emit(cls.id, 'segment_edit', { id: seg.id, text }, 'all');
  audit(user.id, 'segmento.editado', `clase ${cls.id} seg ${seg.seq}`, ip);
  return { segment: C.segView(get('SELECT * FROM segments WHERE id=?', seg.id)) };
});

route('GET', '/api/segments/:id/original', ({ user, params }) => {
  const seg = get('SELECT * FROM segments WHERE id=?', Number(params.id));
  if (!seg) throw U.notFound();
  if (!C.canReadTranscript(user, C.getClass(seg.class_id))) throw U.forbidden();
  return { original: seg.original_text, text: seg.text };
});

// ------------------------------------------------------------------ Alertas sobre segmentos confirmados
function runAlerts(cls, seg) {
  const t0 = Date.now();
  const rules = all(`SELECT r.* FROM alert_rules r JOIN participants p ON p.user_id=r.user_id AND p.class_id=? AND p.status='admitted'
    WHERE r.active=1`, cls.id);
  for (const r of rules) {
    let terms; try { terms = JSON.parse(r.terms); } catch { continue; }
    const m = matchTerms(terms, seg.text, !!r.fuzzy);
    if (!m) continue;
    const now = Date.now();
    const matched = seg.text.slice(m.start, m.end);
    // RN-06: ventana de deduplicación de 5 s + enfriamiento configurable por regla (45 s por defecto)
    if (r.last_term === strip(matched) && now - r.last_fired < 5000) continue;
    if (r.cooldown > 0 && now - r.last_fired < r.cooldown * 1000) continue;
    const { ctx, ms, me } = contextOf(seg.text, m.start, m.end);
    let alertId;
    try {
      alertId = Number(run('INSERT INTO alerts(user_id,rule_id,class_id,segment_id,label,matched,context,ms,me,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
        r.user_id, r.id, cls.id, seg.id, r.label, matched, ctx, ms, me, now).lastInsertRowid);
    } catch { continue; } // misma regla y segmento: no se repite
    run('UPDATE alert_rules SET last_fired=?, last_term=? WHERE id=?', now, strip(matched), r.id);
    const latency = Date.now() - t0;
    run('INSERT INTO metrics(name,value,created_at) VALUES(?,?,?)', 'alert_ms', Math.max(latency, now - seg.created_at), now);
    hub.emit(cls.id, 'alert', { id: alertId, label: r.label, matched, context: ctx, ms, me, segment_id: seg.id, seq: seg.seq, vibrate: !!r.vibrate, created_at: now }, { user: r.user_id });
  }
}

// ------------------------------------------------------------------ Palabras clave e ideas
const insightTimers = new Map();
function scheduleInsights(cls) {
  if (insightTimers.has(cls.id)) return;
  insightTimers.set(cls.id, setTimeout(() => {
    insightTimers.delete(cls.id);
    const fresh = get(`${C.CLASS_SQL} WHERE c.id=?`, cls.id);
    if (!fresh) return;
    hub.emit(cls.id, 'insights', C.insights(fresh, true), 'all');
  }, 4000));
}

route('GET', '/api/classes/:id/insights', ({ user, params }) => {
  const cls = C.getClass(params.id);
  if (!C.canReadSummary(user, cls)) throw U.forbidden();
  return C.insights(cls);
});

// ------------------------------------------------------------------ Resumen revisable y publicación
function generateSummary(cls) {
  const ins = C.insights(cls, true);
  const sum = { auto: true, generated_at: Date.now(), ideas: ins.ideas.map((x) => ({ segment_id: x.segment_id, text: x.text })) };
  run('UPDATE classes SET summary=?, summary_status=? WHERE id=?', JSON.stringify(sum), ins.ideas.length ? 'pendiente_revision' : 'sin_generar', cls.id);
  return sum;
}
const parseSummary = (c) => { try { return c.summary ? JSON.parse(c.summary) : null; } catch { return null; } };

route('GET', '/api/classes/:id/summary', ({ user, params }) => {
  const cls = C.getClass(params.id);
  if (!C.canReadSummary(user, cls)) throw U.forbidden('El resumen de esta clase no está disponible para ti.');
  const isT = user.id === cls.teacher_id;
  if (!isT && cls.status !== 'finalizada') throw U.forbidden('El resumen se publica cuando termina la clase.');
  const sum = parseSummary(cls);
  return { summary: sum, status: cls.summary_status, automatic: !!(sum && sum.auto) };
});

route('POST', '/api/classes/:id/summary/generate', { roles: ['docente'] }, ({ user, params }) => {
  const cls = C.getClass(params.id); C.requireTeacher(user, cls);
  if (cls.status === 'programada' || cls.status === 'borrador') throw U.bad('Aún no hay transcripción para resumir.');
  const sum = generateSummary(cls);
  return { summary: sum, status: C.getClass(cls.id).summary_status };
});

route('PUT', '/api/classes/:id/summary', { roles: ['docente'] }, ({ user, params, body }) => {
  const cls = C.getClass(params.id); C.requireTeacher(user, cls);
  if (!Array.isArray(body.ideas) || body.ideas.length > 20) throw U.bad('El resumen no es válido.');
  const old = parseSummary(cls);
  const ideas = body.ideas.map((i) => ({ segment_id: i.segment_id ? Number(i.segment_id) : null, text: U.str(i.text, 'Cada idea', 3, 400) }));
  const sum = { auto: false, reviewed_at: Date.now(), generated_at: old?.generated_at, ideas };
  run("UPDATE classes SET summary=?, summary_status='revisado' WHERE id=?", JSON.stringify(sum), cls.id);
  return { summary: sum, status: 'revisado' };
});

route('POST', '/api/classes/:id/publish', { roles: ['docente'] }, ({ user, params, body, ip }) => {
  const cls = C.getClass(params.id); C.requireTeacher(user, cls); C.requireActive(cls);
  if (cls.status !== 'finalizada') throw U.bad('Solo se puede publicar cuando la clase ha finalizado.');
  const mode = U.oneOf(body.mode, ['ninguno', 'resumen', 'completo'], 'La opción de publicación');
  if (mode !== 'ninguno' && cls.summary_status === 'pendiente_revision') {
    if (!body.reviewed) throw new U.HttpError(409, 'Revisa el resumen automático antes de publicarlo.');
    run("UPDATE classes SET summary_status='revisado' WHERE id=?", cls.id);
  }
  run('UPDATE classes SET published=?, published_at=? WHERE id=?', mode, mode === 'ninguno' ? null : Date.now(), cls.id);
  audit(user.id, 'clase.publicada', `#${cls.id} ${mode}`, ip);
  hub.emit(cls.id, 'published', { mode }, 'all');
  return { class: C.classView(C.getClass(cls.id), user) };
});

module.exports = { generateSummary, ttsGuard };
