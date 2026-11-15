'use strict';
// Plus: marcas por frase, términos técnicos con definición y vista del docente (sin nombres).
const { route } = require('../lib/app');
const { all, get, run, audit } = require('../lib/db');
const U = require('../lib/util');
const C = require('../lib/ctx');
const { hub } = require('../lib/hub');

const KINDS = ['no_entendi', 'importante', 'examen'];

// Marcar / desmarcar una frase (solo quien puede leer la transcripción; el docente no marca)
route('POST', '/api/segments/:id/mark', ({ user, params, body }) => {
  if (user.role === 'admin' || user.role === 'docente') throw U.forbidden('Las marcas son para estudiantes.');
  const seg = get('SELECT * FROM segments WHERE id=?', Number(params.id));
  if (!seg) throw U.notFound();
  const cls = C.getClass(seg.class_id);
  if (!C.canReadTranscript(user, cls)) throw U.forbidden('No puedes marcar frases de esta clase.');
  const kind = U.oneOf(body.kind, KINDS, 'La marca');
  if (body.on === false) run('DELETE FROM phrase_marks WHERE segment_id=? AND user_id=? AND kind=?', seg.id, user.id, kind);
  else run('INSERT OR IGNORE INTO phrase_marks(class_id,segment_id,user_id,kind,created_at) VALUES(?,?,?,?,?)', cls.id, seg.id, user.id, kind, Date.now());
  hub.emit(cls.id, 'marks', { changed: true }, 'teacher');
  return { ok: true };
});

// Estudiante: sus marcas. Docente: frases más marcadas (solo conteos, anónimo).
route('GET', '/api/classes/:id/marks', ({ user, params }) => {
  const cls = C.getClass(params.id);
  if (user.id === cls.teacher_id) {
    const rows = all(`SELECT s.id segment_id, s.seq, s.text, s.t_ms,
        SUM(m.kind='no_entendi') no_entendi, SUM(m.kind='importante') importante, SUM(m.kind='examen') examen, COUNT(*) total
      FROM phrase_marks m JOIN segments s ON s.id=m.segment_id WHERE m.class_id=? GROUP BY s.id ORDER BY no_entendi DESC, total DESC, s.seq LIMIT 15`, cls.id);
    return { top: rows };
  }
  if (!C.canReadSummary(user, cls)) throw U.forbidden();
  return { mine: all('SELECT segment_id, kind FROM phrase_marks WHERE class_id=? AND user_id=?', cls.id, user.id) };
});

// Términos técnicos: los del vocabulario del curso + los que el docente definió
function glossaryOf(cls) {
  const defs = new Map(all('SELECT term, definition FROM glossary WHERE course_id=?', cls.course_id).map((r) => [r.term.toLowerCase(), r]));
  const vocab = String(cls.vocab || '').split(/[,\n;]+/).map((x) => x.trim()).filter((x) => x.length >= 3 && x.length <= 60);
  const out = new Map();
  for (const t of vocab) out.set(t.toLowerCase(), { term: t, definition: (defs.get(t.toLowerCase()) || {}).definition || '' });
  for (const r of defs.values()) out.set(r.term.toLowerCase(), { term: r.term, definition: r.definition });
  return [...out.values()];
}
route('GET', '/api/classes/:id/glossary', ({ user, params }) => {
  const cls = C.getClass(params.id);
  if (!(user.id === cls.teacher_id || C.canReadSummary(user, cls))) throw U.forbidden();
  return { terms: glossaryOf(cls) };
});
route('PUT', '/api/classes/:id/glossary', { roles: ['docente'] }, ({ user, params, body, ip }) => {
  const cls = C.getClass(params.id); C.requireTeacher(user, cls);
  if (!Array.isArray(body.terms) || body.terms.length > 80) throw U.bad('Envía una lista de hasta 80 términos.');
  const seen = new Set(); const rows = [];
  for (const t of body.terms) {
    const term = U.clean(t.term, 60); if (term.length < 3 || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase()); rows.push([term, U.clean(t.definition, 240)]);
  }
  run('DELETE FROM glossary WHERE course_id=?', cls.course_id);
  for (const [term, def] of rows) run('INSERT INTO glossary(course_id,term,definition) VALUES(?,?,?)', cls.course_id, term, def);
  run('UPDATE courses SET vocab=? WHERE id=?', rows.map((r) => r[0]).join(', ').slice(0, 600), cls.course_id);
  audit(user.id, 'glosario.editado', `curso «${cls.course_name}»: ${rows.length} términos`, ip);
  return { terms: glossaryOf(C.getClass(cls.id)) };
});

module.exports = { glossaryOf };
