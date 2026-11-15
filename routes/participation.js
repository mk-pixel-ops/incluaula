'use strict';
const { route } = require('../lib/app');
const { all, get, run, tx, audit, setting } = require('../lib/db');
const U = require('../lib/util');
const C = require('../lib/ctx');
const { hub } = require('../lib/hub');
const { cloze, strip } = require('../lib/nlp');
const { ttsGuard } = require('./classes');

const OPEN = ['en_espera', 'en_vivo', 'pausada'];
function liveClass(user, id, { open = true } = {}) {
  const cls = C.getClass(id);
  const a = C.requireLive(user, cls);
  if (open && !OPEN.includes(cls.status)) throw U.bad('La clase no está abierta para participar.');
  return { cls, a };
}
const lastSegId = (classId) => get('SELECT id FROM segments WHERE class_id=? ORDER BY seq DESC LIMIT 1', classId)?.id ?? null;

// ------------------------------------------------------------------ Preguntas privadas (RF-22, RF-26, RF-32)
const qView = (q, withAuthor) => {
  const v = { id: q.id, text: q.text, status: q.status, answer: q.answer, shared: !!q.shared, created_at: q.created_at, answered_at: q.answered_at, segment_id: q.segment_id };
  if (q.segment_id) { const s = get('SELECT seq,text FROM segments WHERE id=?', q.segment_id); if (s) v.fragment = { seq: s.seq, text: s.text.slice(0, 160) }; }
  if (withAuthor) v.author = q.alias || q.name;
  return v;
};
const Q_SQL = 'SELECT q.*, u.name, u.alias FROM questions q JOIN users u ON u.id=q.user_id';

route('POST', '/api/classes/:id/questions', ({ user, params, body }) => {
  const { cls, a } = liveClass(user, params.id);
  if (a.mode === 'teacher') throw U.forbidden('Las preguntas las envían los estudiantes.');
  const max = Number(setting('question_max')) || 500;
  const text = U.str(body.text, 'La pregunta', 3, max);
  const gap = (Number(setting('question_interval_s')) || 10) * 1000;
  const last = get('SELECT created_at FROM questions WHERE class_id=? AND user_id=? ORDER BY id DESC LIMIT 1', cls.id, user.id);
  if (last && Date.now() - last.created_at < gap) throw new U.HttpError(429, `Espera ${Math.ceil((gap - (Date.now() - last.created_at)) / 1000)} s para enviar otra pregunta.`, { retry_s: Math.ceil((gap - (Date.now() - last.created_at)) / 1000) });
  let seg = null;
  if (body.segment_id) seg = get('SELECT id FROM segments WHERE id=? AND class_id=?', Number(body.segment_id), cls.id)?.id ?? null;
  const id = Number(run('INSERT INTO questions(class_id,user_id,segment_id,text,created_at) VALUES(?,?,?,?,?)', cls.id, user.id, seg, text, Date.now()).lastInsertRowid);
  const q = get(`${Q_SQL} WHERE q.id=?`, id);
  hub.emit(cls.id, 'question', qView(q, true), 'teacher');
  hub.emit(cls.id, 'question', qView(q, false), { user: user.id });
  return { question: qView(q, false) };
});

route('GET', '/api/classes/:id/questions', ({ user, params }) => {
  const cls = C.getClass(params.id);
  const a = C.accessOf(user, cls);
  if (a.mode === 'teacher') return { questions: all(`${Q_SQL} WHERE q.class_id=? ORDER BY q.id DESC`, cls.id).map((q) => qView(q, true)) };
  if (a.mode !== 'live' && a.mode !== 'history') throw U.forbidden();
  const mine = all(`${Q_SQL} WHERE q.class_id=? AND q.user_id=? ORDER BY q.id DESC`, cls.id, user.id).map((q) => qView(q, false));
  const shared = all(`${Q_SQL} WHERE q.class_id=? AND q.shared=1 ORDER BY q.id DESC`, cls.id).map((q) => ({ id: q.id, text: q.text, answer: q.answer })); // sin identidad
  return { questions: mine, shared };
});

route('PATCH', '/api/questions/:id', { roles: ['docente'] }, ({ user, params, body }) => {
  const q = get(`${Q_SQL} WHERE q.id=?`, Number(params.id));
  if (!q) throw U.notFound();
  const cls = C.getClass(q.class_id); C.requireTeacher(user, cls);
  if (body.answer !== undefined) {
    const ans = U.str(body.answer, 'La respuesta', 1, 800);
    run("UPDATE questions SET answer=?, status='respondido', answered_at=? WHERE id=?", ans, Date.now(), q.id);
  }
  if (body.status) run('UPDATE questions SET status=? WHERE id=?', U.oneOf(body.status, ['recibido', 'atendido', 'respondido', 'cerrado'], 'El estado'), q.id);
  if (body.share !== undefined) {
    const cur = get('SELECT * FROM questions WHERE id=?', q.id);
    if (body.share && !cur.answer) throw U.bad('Escribe una respuesta antes de compartirla con el grupo.');
    run('UPDATE questions SET shared=? WHERE id=?', body.share ? 1 : 0, q.id);
    if (body.share) hub.emit(cls.id, 'shared_answer', { id: q.id, text: q.text, answer: cur.answer }, 'all'); // no revela quién preguntó
  }
  const fresh = get(`${Q_SQL} WHERE q.id=?`, q.id);
  hub.emit(cls.id, 'question', qView(fresh, true), 'teacher');
  hub.emit(cls.id, 'question', qView(fresh, false), { user: fresh.user_id });
  return { question: qView(fresh, true) };
});

// ------------------------------------------------------------------ Aclaraciones agrupadas (RF-23, RF-29)
const CLAR_KINDS = { repite: 'Repetir la última idea', despacio: 'Hablar más despacio', ejemplo: 'Dar un ejemplo', termino: 'Explicar un término', otra: 'Otra duda' };
function clarSummary(classId) {
  const rows = all(`SELECT kind, COUNT(DISTINCT user_id) n, MAX(created_at) last FROM clarifications WHERE class_id=? AND resolved=0 GROUP BY kind ORDER BY n DESC`, classId);
  const texts = all(`SELECT id,kind,text,created_at FROM clarifications WHERE class_id=? AND resolved=0 AND text IS NOT NULL AND text!='' ORDER BY id DESC LIMIT 20`, classId); // sin nombres
  return { groups: rows.map((r) => ({ kind: r.kind, label: CLAR_KINDS[r.kind], count: r.n, last: r.last })), texts };
}
route('POST', '/api/classes/:id/clarifications', ({ user, params, body }) => {
  const { cls, a } = liveClass(user, params.id);
  if (a.mode === 'teacher') throw U.forbidden();
  const kind = U.oneOf(body.kind, Object.keys(CLAR_KINDS), 'El tipo de aclaración');
  const text = kind === 'otra' || kind === 'termino' ? U.str(body.text, 'La duda', 2, 160) : U.clean(body.text, 160) || null;
  const last = get('SELECT created_at FROM clarifications WHERE class_id=? AND user_id=? ORDER BY id DESC LIMIT 1', cls.id, user.id);
  if (last && Date.now() - last.created_at < 6000) throw new U.HttpError(429, 'Espera unos segundos antes de enviar otra aclaración.');
  run('INSERT INTO clarifications(class_id,user_id,kind,text,segment_id,created_at) VALUES(?,?,?,?,?,?)', cls.id, user.id, kind, text, lastSegId(cls.id), Date.now());
  hub.emit(cls.id, 'clarifications', clarSummary(cls.id), 'teacher');
  return { ok: true };
});
route('GET', '/api/classes/:id/clarifications', { roles: ['docente'] }, ({ user, params }) => {
  const cls = C.getClass(params.id); C.requireTeacher(user, cls);
  return clarSummary(cls.id);
});
route('POST', '/api/classes/:id/clarifications/resolve', { roles: ['docente'] }, ({ user, params, body }) => {
  const cls = C.getClass(params.id); C.requireTeacher(user, cls);
  if (body.kind) run('UPDATE clarifications SET resolved=1 WHERE class_id=? AND kind=?', cls.id, U.oneOf(body.kind, Object.keys(CLAR_KINDS), 'El tipo'));
  else run('UPDATE clarifications SET resolved=1 WHERE class_id=?', cls.id);
  const s = clarSummary(cls.id);
  hub.emit(cls.id, 'clarifications', s, 'teacher');
  return s;
});

// ------------------------------------------------------------------ Turnos y aportes escritos (RF-24, RF-25, RF-31)
const T_SQL = 'SELECT t.*, u.name, u.alias FROM turns t JOIN users u ON u.id=t.user_id';
const tView = (t, forTeacher) => ({ id: t.id, kind: t.kind, text: t.text, status: t.status, anonymous: !!t.anonymous, created_at: t.created_at, author: forTeacher || !t.anonymous ? (t.alias || t.name) : 'Anónimo', user_id: forTeacher ? t.user_id : undefined });

route('POST', '/api/classes/:id/turns', ({ user, params, body }) => {
  const { cls, a } = liveClass(user, params.id);
  if (a.mode === 'teacher') throw U.forbidden();
  const kind = U.oneOf(body.kind, ['palabra', 'escrito'], 'El tipo de turno');
  const dup = get("SELECT 1 x FROM turns WHERE class_id=? AND user_id=? AND kind=? AND status IN('solicitado','asignado') AND kind='palabra'", cls.id, user.id, kind);
  if (dup) throw U.bad('Ya tienes una solicitud de palabra activa.');
  const text = kind === 'escrito' ? U.str(body.text, 'Tu aporte', 3, 400) : null; // el micrófono nunca se activa automáticamente (RN-03)
  const now = Date.now();
  const id = Number(run('INSERT INTO turns(class_id,user_id,kind,text,anonymous,created_at,updated_at) VALUES(?,?,?,?,?,?,?)', cls.id, user.id, kind, text, body.anonymous ? 1 : 0, now, now).lastInsertRowid);
  const t = get(`${T_SQL} WHERE t.id=?`, id);
  hub.emit(cls.id, 'turn', tView(t, true), 'teacher');
  hub.emit(cls.id, 'turn', tView(t, false), { user: user.id });
  return { turn: tView(t, false) };
});

route('GET', '/api/classes/:id/turns', ({ user, params }) => {
  const cls = C.getClass(params.id);
  const a = C.accessOf(user, cls);
  if (a.mode === 'teacher') return { turns: all(`${T_SQL} WHERE t.class_id=? ORDER BY t.id DESC LIMIT 100`, cls.id).map((t) => tView(t, true)) };
  if (a.mode !== 'live' && a.mode !== 'history') throw U.forbidden();
  return {
    turns: all(`${T_SQL} WHERE t.class_id=? AND t.user_id=? ORDER BY t.id DESC LIMIT 50`, cls.id, user.id).map((t) => tView(t, false)),
    feed: all(`${T_SQL} WHERE t.class_id=? AND t.status='publicado' ORDER BY t.id DESC LIMIT 50`, cls.id).map((t) => tView(t, false)),
  };
});

route('PATCH', '/api/turns/:id', ({ user, params, body }) => {
  const t = get(`${T_SQL} WHERE t.id=?`, Number(params.id));
  if (!t) throw U.notFound();
  const cls = C.getClass(t.class_id);
  const isTeacher = user.role === 'docente' && cls.teacher_id === user.id;
  const action = U.oneOf(body.action, ['assign', 'finish', 'cancel', 'read', 'publish'], 'La acción');
  if (!isTeacher && !(action === 'cancel' && t.user_id === user.id)) throw U.forbidden();
  const upd = (st) => run('UPDATE turns SET status=?, updated_at=? WHERE id=?', st, Date.now(), t.id);
  if (action === 'assign') { if (t.kind !== 'palabra') throw U.bad('Solo se asigna la palabra en solicitudes de turno.'); upd('asignado'); }
  if (action === 'finish') upd('finalizado');
  if (action === 'cancel') upd('cancelado');
  if (action === 'publish') { if (t.kind !== 'escrito') throw U.bad('Solo se publican aportes escritos.'); upd('publicado'); }
  if (action === 'read') {
    if (t.kind !== 'escrito') throw U.bad('Solo se leen en voz alta los aportes escritos.');
    if (!cls.tts_device) throw U.bad('Designa primero el equipo que reproducirá la voz.');
    upd('leido');
    ttsGuard.set(cls.id, { norm: strip(t.text), until: Date.now() + t.text.length * 90 + 3000 });
    hub.emit(cls.id, 'tts', { turn_id: t.id, text: t.text, device: cls.tts_device, author: t.anonymous ? 'Anónimo' : (t.alias || t.name) }, 'teacher');
  }
  const fresh = get(`${T_SQL} WHERE t.id=?`, t.id);
  hub.emit(cls.id, 'turn', tView(fresh, true), 'teacher');
  hub.emit(cls.id, 'turn', tView(fresh, false), { user: fresh.user_id });
  if (fresh.status === 'publicado') hub.emit(cls.id, 'contribution', tView(fresh, false), 'all');
  return { turn: tView(fresh, isTeacher) };
});

route('POST', '/api/classes/:id/tts-stop', { roles: ['docente'] }, ({ user, params }) => {
  const cls = C.getClass(params.id); C.requireTeacher(user, cls);
  ttsGuard.delete(cls.id);
  hub.emit(cls.id, 'tts_stop', {}, 'teacher');
  return { ok: true };
});

// ------------------------------------------------------------------ Actividades breves (RF-27, RF-30)
const DEFAULT_COMP = ['Lo entendí bien', 'Más o menos', 'Necesito otro ejemplo'];
function effStatus(a) { return a.status === 'cerrada' || (a.closes_at && Date.now() > a.closes_at) ? 'cerrada' : 'abierta'; }
function results(a) {
  const rs = all('SELECT answer FROM activity_responses WHERE activity_id=?', a.id);
  const opts = JSON.parse(a.options);
  const out = { total: rs.length };
  if (a.kind === 'abierta') out.texts = rs.map((r) => r.answer);
  else out.counts = opts.map((_, i) => rs.filter((r) => r.answer === String(i)).length);
  return out;
}
function actView(a, user, isTeacher) {
  const st = effStatus(a);
  const v = { id: a.id, kind: a.kind, prompt: a.prompt, options: JSON.parse(a.options), status: st, closes_at: a.closes_at, shared: !!a.shared, created_at: a.created_at };
  if (isTeacher) { v.correct = a.correct; v.results = results(a); }
  else {
    if (user.id !== -1) { // -1 = difusión general: no incluye la respuesta personal
      const mine = get('SELECT answer FROM activity_responses WHERE activity_id=? AND user_id=?', a.id, user.id);
      v.mine = mine ? mine.answer : null;
    }
    if (a.shared) { v.results = results(a); if (a.kind !== 'abierta') v.results.texts = undefined; v.correct = a.correct; }
    if (a.kind === 'abierta' && v.results) v.results = { total: v.results.total };
  }
  return v;
}

route('POST', '/api/classes/:id/activities', { roles: ['docente'] }, ({ user, params, body }) => {
  const cls = C.getClass(params.id); C.requireTeacher(user, cls);
  if (!OPEN.includes(cls.status)) throw U.bad('La clase no está abierta.');
  const kind = U.oneOf(body.kind, ['abierta', 'multiple', 'encuesta', 'comprension'], 'El tipo de actividad');
  const prompt = U.str(body.prompt, 'La pregunta', 3, 300);
  let options = [];
  if (kind === 'comprension') options = DEFAULT_COMP;
  else if (kind !== 'abierta') {
    options = (Array.isArray(body.options) ? body.options : []).map((o) => U.clean(o, 120)).filter(Boolean);
    if (options.length < 2 || options.length > 6) throw U.bad('Escribe entre 2 y 6 opciones.');
  }
  let correct = null;
  if (kind === 'multiple' && body.correct !== undefined && body.correct !== null && body.correct !== '') correct = U.int(Number(body.correct), 'La respuesta correcta', 0, options.length - 1);
  const mins = body.minutes ? U.int(Number(body.minutes), 'La duración', 1, 120) : null;
  const id = Number(run('INSERT INTO activities(class_id,kind,prompt,options,correct,closes_at,created_at) VALUES(?,?,?,?,?,?,?)', cls.id, kind, prompt, JSON.stringify(options), correct, mins ? Date.now() + mins * 60e3 : null, Date.now()).lastInsertRowid);
  const a = get('SELECT * FROM activities WHERE id=?', id);
  hub.emit(cls.id, 'activity', actView(a, { id: -1 }, false), 'students');
  hub.emit(cls.id, 'activity', actView(a, user, true), 'teacher');
  return { activity: actView(a, user, true) };
});

route('GET', '/api/classes/:id/activities', ({ user, params }) => {
  const cls = C.getClass(params.id);
  const a = C.accessOf(user, cls);
  if (!['teacher', 'live', 'history'].includes(a.mode)) throw U.forbidden();
  const rows = all('SELECT * FROM activities WHERE class_id=? ORDER BY id DESC', cls.id);
  return { activities: rows.map((r) => actView(r, user, a.mode === 'teacher')) };
});

route('POST', '/api/activities/:id/respond', ({ user, params, body }) => {
  const act = get('SELECT * FROM activities WHERE id=?', Number(params.id));
  if (!act) throw U.notFound();
  const cls = C.getClass(act.class_id);
  const a = C.requireLive(user, cls);
  if (a.mode === 'teacher') throw U.forbidden();
  if (effStatus(act) === 'cerrada') throw U.bad('Esta actividad ya está cerrada.');
  const opts = JSON.parse(act.options);
  let ans;
  if (act.kind === 'abierta') ans = U.str(body.answer, 'Tu respuesta', 1, 300);
  else ans = String(U.int(Number(body.answer), 'La opción', 0, opts.length - 1));
  run(`INSERT INTO activity_responses(activity_id,user_id,answer,created_at) VALUES(?,?,?,?)
    ON CONFLICT(activity_id,user_id) DO UPDATE SET answer=excluded.answer, created_at=excluded.created_at`, act.id, user.id, ans, Date.now());
  hub.emit(cls.id, 'activity_stats', { id: act.id, results: results(act) }, 'teacher');
  return { ok: true, mine: ans };
});

route('PATCH', '/api/activities/:id', { roles: ['docente'] }, ({ user, params, body }) => {
  const act = get('SELECT * FROM activities WHERE id=?', Number(params.id));
  if (!act) throw U.notFound();
  const cls = C.getClass(act.class_id); C.requireTeacher(user, cls);
  const action = U.oneOf(body.action, ['close', 'extend', 'share', 'unshare'], 'La acción');
  if (action === 'close') run("UPDATE activities SET status='cerrada' WHERE id=?", act.id);
  if (action === 'extend') {
    const mins = U.int(Number(body.minutes || 2), 'Los minutos', 1, 60);
    run("UPDATE activities SET status='abierta', closes_at=? WHERE id=?", Math.max(Date.now(), act.closes_at || 0) + mins * 60e3, act.id);
  }
  if (action === 'share') {
    if (effStatus(get('SELECT * FROM activities WHERE id=?', act.id)) !== 'cerrada') run("UPDATE activities SET status='cerrada' WHERE id=?", act.id);
    run('UPDATE activities SET shared=1 WHERE id=?', act.id);
  }
  if (action === 'unshare') run('UPDATE activities SET shared=0 WHERE id=?', act.id);
  const fresh = get('SELECT * FROM activities WHERE id=?', act.id);
  hub.emit(cls.id, 'activity', actView(fresh, { id: -1 }, false), 'students'); // resultados agregados, nunca nombres (RN-13)
  hub.emit(cls.id, 'activity', actView(fresh, user, true), 'teacher');
  return { activity: actView(fresh, user, true) };
});

// ------------------------------------------------------------------ PLUS: Pulso de comprensión
const PULSE_KINDS = ['perdi', 'despacio', 'repite', 'entendi'];
route('POST', '/api/classes/:id/pulse', ({ user, params, body }) => {
  const { cls, a } = liveClass(user, params.id);
  if (a.mode === 'teacher') throw U.forbidden('El pulso lo envían los estudiantes.');
  if (cls.status !== 'en_vivo') throw U.bad('El pulso funciona cuando la clase está en vivo.');
  const kind = U.oneOf(body.kind, PULSE_KINDS, 'La señal');
  const rl = U.hit(`pulse:${cls.id}:${user.id}`, 1, 8000);
  if (!rl.ok) throw new U.HttpError(429, `Espera ${Math.ceil(rl.retryMs / 1000)} s antes de enviar otra señal.`, { retry_s: Math.ceil(rl.retryMs / 1000) });
  const now = Date.now();
  const seg = lastSegId(cls.id);
  run('INSERT INTO pulse_events(class_id,user_id,kind,segment_id,t_ms,created_at) VALUES(?,?,?,?,?,?)', cls.id, user.id, kind, seg, now - (cls.started_at || now), now);
  const sum = C.pulseSummary(cls.id);
  hub.emit(cls.id, 'pulse', sum, 'all');
  detectConfusion(cls, sum);
  return { ok: true, summary: sum };
});

function detectConfusion(cls, sum) {
  const now = Date.now();
  const admitted = Math.max(1, C.admittedCount(cls.id));
  const thr = Math.max(2, Math.ceil(0.25 * admitted));
  const who = all(`SELECT DISTINCT user_id FROM pulse_events WHERE class_id=? AND created_at>=? AND kind IN('perdi','repite')`, cls.id, now - 60e3);
  if (who.length < thr) return;
  const lastM = get('SELECT created_at FROM confusion_moments WHERE class_id=? ORDER BY id DESC LIMIT 1', cls.id);
  if (lastM && now - lastM.created_at < 75e3) return;
  const sig = get('SELECT COUNT(*) n FROM pulse_events WHERE class_id=? AND created_at>=? AND kind IN(\'perdi\',\'repite\',\'despacio\')', cls.id, now - 60e3).n;
  // el momento se ancla al fragmento que más señales recibió en el último minuto
  const top = get(`SELECT segment_id, COUNT(*) n FROM pulse_events WHERE class_id=? AND created_at>=? AND kind IN('perdi','repite') AND segment_id IS NOT NULL
    GROUP BY segment_id ORDER BY n DESC, segment_id DESC LIMIT 1`, cls.id, now - 60e3);
  const id = Number(run('INSERT INTO confusion_moments(class_id,segment_id,t_ms,signals,students,created_at) VALUES(?,?,?,?,?,?)', cls.id, top?.segment_id ?? lastSegId(cls.id), now - (cls.started_at || now), sig, who.length, now).lastInsertRowid);
  const seg = top?.segment_id ? get('SELECT seq,text FROM segments WHERE id=?', top.segment_id) : null;
  hub.emit(cls.id, 'confusion', { id, students: who.length, signals: sig, text: seg?.text ?? null, seq: seg?.seq ?? null, t_ms: now - (cls.started_at || now) }, 'teacher');
}

route('GET', '/api/classes/:id/pulse', ({ user, params }) => {
  const cls = C.getClass(params.id);
  const a = C.accessOf(user, cls);
  if (a.mode === 'teacher') return { live: C.pulseSummary(cls.id), report: C.pulseReport(cls, true) };
  if (a.mode === 'live') return { live: C.pulseSummary(cls.id) };
  if (a.mode === 'history') return { live: null, report: C.pulseReport(cls, cls.published === 'completo') };
  throw U.forbidden();
});

// Repaso dirigido: fragmentos donde el grupo se confundió + preguntas de autoevaluación
route('GET', '/api/classes/:id/review', ({ user, params }) => {
  const cls = C.getClass(params.id);
  if (!C.canReadTranscript(user, cls)) throw U.forbidden('El docente publicó solo el resumen: el repaso dirigido necesita la transcripción.');
  if (cls.status !== 'finalizada') throw U.bad('El repaso dirigido se arma cuando termina la clase.');
  const ins = C.insights(cls);
  const kws = require('../lib/nlp').keywords(all('SELECT id,seq,text FROM segments WHERE class_id=? ORDER BY seq', cls.id), cls.vocab, 14);
  const moments = all('SELECT * FROM confusion_moments WHERE class_id=? ORDER BY t_ms', cls.id);
  const mySegs = new Set(all("SELECT segment_id FROM pulse_events WHERE class_id=? AND user_id=? AND kind IN('perdi','repite','despacio')", cls.id, user.id).map((r) => r.segment_id));
  const items = [];
  const seen = new Set();
  const add = (segId, origin, extra = {}) => {
    if (!segId || seen.has(segId)) return;
    const s = get('SELECT * FROM segments WHERE class_id=? AND id=?', cls.id, segId);
    if (!s) return;
    seen.add(segId);
    const around = all('SELECT seq,text FROM segments WHERE class_id=? AND seq BETWEEN ? AND ? ORDER BY seq', cls.id, s.seq - 1, s.seq + 1);
    let q = cloze(s, kws);
    for (let d = 1; !q && d <= 2; d++) {
      const nb = all('SELECT * FROM segments WHERE class_id=? AND seq IN(?,?)', cls.id, s.seq - d, s.seq + d);
      for (const n of nb) { q = q || cloze(n, kws); }
    }
    items.push({ segment_id: s.id, seq: s.seq, t_ms: s.t_ms, origin, context: around, quiz: q, ...extra });
  };
  moments.forEach((m) => add(m.segment_id, 'grupo', { students: m.students }));
  [...mySegs].forEach((id) => add(id, 'personal'));
  return { items, keywords: ins.keywords.slice(0, 8) };
});

module.exports = { clarSummary };
