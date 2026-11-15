'use strict';
const { route } = require('../lib/app');
const { all, get, run, audit } = require('../lib/db');
const U = require('../lib/util');
const C = require('../lib/ctx');
const { matchTerms, contextOf } = require('../lib/alerts');
const { strip } = require('../lib/nlp');

// ------------------------------------------------------------------ Reglas de alerta personales (RF-17)
const ruleView = (r) => ({ id: r.id, label: r.label, terms: JSON.parse(r.terms), fuzzy: !!r.fuzzy, cooldown: r.cooldown, active: !!r.active, vibrate: !!r.vibrate, created_at: r.created_at });
function parseRule(body) {
  const label = U.str(body.label, 'El nombre de la regla', 2, 50);
  const terms = (Array.isArray(body.terms) ? body.terms : String(body.terms || '').split(/[,\n]/)).map((t) => U.clean(t, 60)).filter(Boolean);
  if (!terms.length) throw U.bad('Escribe al menos una palabra, nombre o frase.');
  if (terms.length > 10) throw U.bad('Una regla admite hasta 10 términos o variantes.');
  if (terms.some((t) => strip(t).replace(/[^a-z0-9]/g, '').length < 2)) throw U.bad('Cada término debe tener al menos 2 letras.');
  const cooldown = body.cooldown === undefined ? 45 : U.int(Number(body.cooldown), 'El enfriamiento', 0, 600);
  return { label, terms: [...new Set(terms)], fuzzy: body.fuzzy === false ? 0 : 1, cooldown, vibrate: body.vibrate ? 1 : 0 };
}

route('GET', '/api/alert-rules', ({ user }) => ({ rules: all('SELECT * FROM alert_rules WHERE user_id=? ORDER BY id', user.id).map(ruleView) }));
route('POST', '/api/alert-rules', ({ user, body }) => {
  if (user.role === 'admin' || user.role === 'docente') throw U.forbidden('Las alertas personales son para estudiantes.');
  if (get('SELECT COUNT(*) n FROM alert_rules WHERE user_id=?', user.id).n >= 20) throw U.bad('Llegaste al máximo de 20 reglas.');
  const r = parseRule(body);
  const id = Number(run('INSERT INTO alert_rules(user_id,label,terms,fuzzy,cooldown,vibrate,created_at) VALUES(?,?,?,?,?,?,?)', user.id, r.label, JSON.stringify(r.terms), r.fuzzy, r.cooldown, r.vibrate, Date.now()).lastInsertRowid);
  return { rule: ruleView(get('SELECT * FROM alert_rules WHERE id=?', id)) };
});
route('PATCH', '/api/alert-rules/:id', ({ user, params, body }) => {
  const cur = get('SELECT * FROM alert_rules WHERE id=? AND user_id=?', Number(params.id), user.id);
  if (!cur) throw U.notFound('No se encontró la regla.');
  if (body.active !== undefined && Object.keys(body).length === 1) run('UPDATE alert_rules SET active=? WHERE id=?', body.active ? 1 : 0, cur.id);
  else {
    const r = parseRule({ label: cur.label, terms: JSON.parse(cur.terms), fuzzy: !!cur.fuzzy, cooldown: cur.cooldown, vibrate: cur.vibrate, ...body });
    run('UPDATE alert_rules SET label=?, terms=?, fuzzy=?, cooldown=?, vibrate=?, active=? WHERE id=?', r.label, JSON.stringify(r.terms), r.fuzzy, r.cooldown, r.vibrate, body.active === undefined ? cur.active : (body.active ? 1 : 0), cur.id);
  }
  return { rule: ruleView(get('SELECT * FROM alert_rules WHERE id=?', cur.id)) };
});
route('DELETE', '/api/alert-rules/:id', ({ user, params }) => {
  run('DELETE FROM alert_rules WHERE id=? AND user_id=?', Number(params.id), user.id);
  return { ok: true };
});
// Probar una regla sin necesidad de clase en vivo
route('POST', '/api/alert-rules/test', ({ body }) => {
  const terms = (Array.isArray(body.terms) ? body.terms : String(body.terms || '').split(/[,\n]/)).map((t) => U.clean(t, 60)).filter(Boolean).slice(0, 10);
  const text = U.str(body.text, 'El texto de prueba', 1, 500);
  const m = matchTerms(terms, text, body.fuzzy !== false);
  if (!m) return { match: false };
  const { ctx, ms, me } = contextOf(text, m.start, m.end);
  return { match: true, matched: text.slice(m.start, m.end), context: ctx, ms, me };
});

// ------------------------------------------------------------------ Historial de alertas (RF-21)
route('GET', '/api/alerts', ({ user, query }) => {
  const rows = all(`SELECT a.*, c.title class_title, c.status class_status, c.published, c.teacher_id, s.seq FROM alerts a
    JOIN classes c ON c.id=a.class_id JOIN segments s ON s.id=a.segment_id
    WHERE a.user_id=? ${query.class_id ? 'AND a.class_id=?' : ''} ${query.unread ? 'AND a.read=0' : ''} ORDER BY a.id DESC LIMIT 200`,
    ...(query.class_id ? [user.id, Number(query.class_id)] : [user.id]));
  return {
    alerts: rows.map((a) => {
      const cls = C.getClass(a.class_id);
      const readable = C.canReadTranscript(user, cls); // el fragmento solo se muestra mientras siga autorizado
      return { id: a.id, label: a.label, matched: a.matched, context: readable ? a.context : null, ms: a.ms, me: a.me, class_id: a.class_id, class_title: a.class_title, seq: a.seq, segment_id: a.segment_id, created_at: a.created_at, read: !!a.read, bookmarked: !!a.bookmarked, readable };
    }),
  };
});
route('PATCH', '/api/alerts/:id', ({ user, params, body }) => {
  const a = get('SELECT * FROM alerts WHERE id=? AND user_id=?', Number(params.id), user.id);
  if (!a) throw U.notFound();
  if (body.read !== undefined) run('UPDATE alerts SET read=? WHERE id=?', body.read ? 1 : 0, a.id);
  if (body.bookmarked !== undefined) {
    const cls = C.getClass(a.class_id);
    if (body.bookmarked && !C.canReadTranscript(user, cls)) throw U.forbidden('El fragmento ya no está autorizado.');
    run('UPDATE alerts SET bookmarked=? WHERE id=?', body.bookmarked ? 1 : 0, a.id);
    const ex = get("SELECT id FROM notes WHERE user_id=? AND segment_id=? AND kind='marcador'", user.id, a.segment_id);
    if (body.bookmarked && !ex) run("INSERT INTO notes(user_id,class_id,segment_id,kind,text,created_at) VALUES(?,?,?,'marcador',?,?)", user.id, a.class_id, a.segment_id, `Alerta: ${a.label}`, Date.now());
    if (!body.bookmarked && ex) run('DELETE FROM notes WHERE id=?', ex.id);
  }
  return { ok: true };
});
route('POST', '/api/alerts/read-all', ({ user }) => { run('UPDATE alerts SET read=1 WHERE user_id=?', user.id); return { ok: true }; });

// ------------------------------------------------------------------ Notas y marcadores privados (RF-35)
const nView = (n) => ({ id: n.id, kind: n.kind, text: n.text, segment_id: n.segment_id, class_id: n.class_id, created_at: n.created_at, fragment: n.stext ?? null, seq: n.sseq ?? null });
route('GET', '/api/classes/:id/notes', ({ user, params }) => {
  const cls = C.getClass(params.id);
  const a = C.accessOf(user, cls);
  if (!['live', 'history', 'closed'].includes(a.mode)) throw U.forbidden();
  const readable = C.canReadTranscript(user, cls);
  const rows = all(`SELECT n.*, s.text stext, s.seq sseq FROM notes n LEFT JOIN segments s ON s.id=n.segment_id WHERE n.user_id=? AND n.class_id=? ORDER BY n.id DESC`, user.id, cls.id);
  return { notes: rows.map((n) => nView({ ...n, stext: readable ? n.stext : null })) };
});
route('POST', '/api/classes/:id/notes', ({ user, params, body }) => {
  const cls = C.getClass(params.id);
  const a = C.accessOf(user, cls);
  if (!['live', 'history'].includes(a.mode)) throw U.forbidden();
  const kind = U.oneOf(body.kind || 'nota', ['nota', 'marcador'], 'El tipo');
  const text = kind === 'nota' ? U.str(body.text, 'La nota', 1, 600) : U.clean(body.text, 200);
  let seg = null;
  if (body.segment_id) {
    seg = get('SELECT id FROM segments WHERE id=? AND class_id=?', Number(body.segment_id), cls.id)?.id ?? null;
    if (seg && !C.canReadTranscript(user, cls)) throw U.forbidden();
  }
  const id = Number(run('INSERT INTO notes(user_id,class_id,segment_id,kind,text,created_at) VALUES(?,?,?,?,?,?)', user.id, cls.id, seg, kind, text, Date.now()).lastInsertRowid);
  const n = get('SELECT n.*, s.text stext, s.seq sseq FROM notes n LEFT JOIN segments s ON s.id=n.segment_id WHERE n.id=?', id);
  return { note: nView(n) };
});
route('DELETE', '/api/notes/:id', ({ user, params }) => { run('DELETE FROM notes WHERE id=? AND user_id=?', Number(params.id), user.id); return { ok: true }; });
route('GET', '/api/notes', ({ user }) => {
  const rows = all(`SELECT n.*, s.text stext, s.seq sseq, c.title class_title FROM notes n JOIN classes c ON c.id=n.class_id LEFT JOIN segments s ON s.id=n.segment_id WHERE n.user_id=? ORDER BY n.id DESC LIMIT 300`, user.id);
  return { notes: rows.map((n) => ({ ...nView({ ...n, stext: C.canReadTranscript(user, C.getClass(n.class_id)) ? n.stext : null }), class_title: n.class_title })) };
});

// ------------------------------------------------------------------ Materiales (RF-36, RN-16)
const MAX_FILE = 2 * 1024 * 1024;
const FILE_TYPES = {
  pdf: { mime: 'application/pdf', test: (b) => b.slice(0, 5).toString() === '%PDF-' },
  png: { mime: 'image/png', test: (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  jpg: { mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  jpeg: { mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  txt: { mime: 'text/plain; charset=utf-8', test: (b) => !b.includes(0) },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', test: (b) => b.slice(0, 2).toString() === 'PK' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', test: (b) => b.slice(0, 2).toString() === 'PK' },
};
const matView = (m) => ({ id: m.id, title: m.title, kind: m.kind, url: m.url, filename: m.filename, size: m.size, created_at: m.created_at });

function canSeeMaterials(user, cls) {
  const a = C.accessOf(user, cls);
  return a.mode === 'teacher' || a.mode === 'live' || (a.mode === 'history' && cls.published !== 'ninguno');
}
route('GET', '/api/classes/:id/materials', ({ user, params }) => {
  const cls = C.getClass(params.id);
  if (!canSeeMaterials(user, cls)) throw U.forbidden();
  return { materials: all('SELECT id,title,kind,url,filename,size,created_at FROM materials WHERE class_id=? ORDER BY id DESC', cls.id).map(matView) };
});
route('POST', '/api/classes/:id/materials', { roles: ['docente'], limit: 3.2 * 1024 * 1024 }, ({ user, params, body, ip }) => {
  const cls = C.getClass(params.id); C.requireTeacher(user, cls);
  const title = U.str(body.title, 'El título', 2, 120);
  let id;
  if (body.url) {
    let u; try { u = new URL(String(body.url)); } catch { throw U.bad('El enlace no es válido.'); }
    if (!['http:', 'https:'].includes(u.protocol)) throw U.bad('Solo se admiten enlaces http o https.');
    id = Number(run("INSERT INTO materials(class_id,title,kind,url,created_at) VALUES(?,?,'enlace',?,?)", cls.id, title, u.href, Date.now()).lastInsertRowid);
  } else {
    const filename = U.str(body.filename, 'El nombre del archivo', 1, 120).replace(/[^\w.\- áéíóúñÁÉÍÓÚÑ()]/g, '_');
    const ext = filename.split('.').pop().toLowerCase();
    const ft = FILE_TYPES[ext];
    if (!ft) throw U.bad('Tipo de archivo no permitido. Usa PDF, PNG, JPG, TXT, DOCX o PPTX.');
    const buf = Buffer.from(String(body.data || ''), 'base64');
    if (!buf.length) throw U.bad('El archivo está vacío.');
    if (buf.length > MAX_FILE) throw U.bad('El archivo supera el máximo de 2 MB.');
    if (!ft.test(buf)) throw U.bad('El contenido del archivo no corresponde a su extensión.'); // validación por tipo real
    id = Number(run("INSERT INTO materials(class_id,title,kind,filename,mime,size,data,created_at) VALUES(?,?,'archivo',?,?,?,?,?)", cls.id, title, filename, ft.mime, buf.length, buf, Date.now()).lastInsertRowid);
  }
  audit(user.id, 'material.agregado', `clase ${cls.id}`, ip);
  const m = get('SELECT id,title,kind,url,filename,size,created_at FROM materials WHERE id=?', id);
  require('../lib/hub').hub.emit(cls.id, 'material', matView(m), 'all');
  return { material: matView(m) };
});
route('GET', '/api/materials/:id/download', ({ user, params }) => {
  const m = get('SELECT * FROM materials WHERE id=?', Number(params.id));
  if (!m || m.kind !== 'archivo') throw U.notFound();
  if (!canSeeMaterials(user, C.getClass(m.class_id))) throw U.forbidden();
  const inline = m.mime.startsWith('image/') ? 'inline' : 'attachment';
  return { __raw: true, body: Buffer.from(m.data), headers: { 'Content-Type': m.mime, 'Content-Disposition': `${inline}; filename*=UTF-8''${encodeURIComponent(m.filename)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' } };
});
route('DELETE', '/api/materials/:id', { roles: ['docente'] }, ({ user, params }) => {
  const m = get('SELECT * FROM materials WHERE id=?', Number(params.id));
  if (!m) throw U.notFound();
  C.requireTeacher(user, C.getClass(m.class_id));
  run('DELETE FROM materials WHERE id=?', m.id);
  return { ok: true };
});

// ------------------------------------------------------------------ Historial, búsqueda y exportación (RF-33, RF-34)
function historyClasses(user) {
  if (user.role === 'docente') return all(`${C.CLASS_SQL} WHERE c.teacher_id=? AND c.status='finalizada' AND c.archived=0 ORDER BY c.ended_at DESC`, user.id);
  if (user.role === 'admin') return [];
  return all(`${C.CLASS_SQL} WHERE c.status='finalizada' AND c.archived=0 AND c.suspended=0 AND c.published!='ninguno' ORDER BY c.ended_at DESC`).filter((c) => C.accessOf(user, c).mode === 'history');
}
route('GET', '/api/history', ({ user, query }) => {
  const classes = historyClasses(user);
  const q = strip(U.clean(query.q, 80));
  const base = classes.map((c) => ({ ...C.classView(c, user), segments: get('SELECT COUNT(*) n FROM segments WHERE class_id=?', c.id).n }));
  if (!q) return { classes: base, hits: [] };
  const hits = [];
  for (const c of classes) {
    if (!C.canReadTranscript(user, c)) continue;
    for (const s of all('SELECT id,seq,text,t_ms FROM segments WHERE class_id=? ORDER BY seq', c.id)) {
      if (strip(s.text).includes(q)) hits.push({ class_id: c.id, class_title: c.title, course: c.course_name, segment_id: s.id, seq: s.seq, t_ms: s.t_ms, text: s.text });
      if (hits.length >= 60) break;
    }
  }
  const titles = new Set(hits.map((h) => h.class_id));
  return { classes: base.filter((c) => titles.has(c.id) || strip(c.title + ' ' + c.course).includes(q)), hits };
});

const fmtT = (ms) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
route('GET', '/api/classes/:id/export', ({ user, params, query }) => {
  const { FORMATS } = require('../lib/export');
  const cls = C.getClass(params.id);
  if (!C.canReadSummary(user, cls)) throw U.forbidden('No tienes permiso para exportar esta clase.');
  const fmt = FORMATS[String((query && query.format) || 'txt').toLowerCase()];
  if (!fmt) throw U.bad('Formato no válido. Usa docx, pdf, txt o md.');
  const sum = (() => { try { return JSON.parse(cls.summary); } catch { return null; } })();
  const model = {
    title: cls.title, course: cls.course_name, teacher: cls.teacher_name,
    date: new Date(cls.started_at || cls.created_at).toLocaleString('es-PE'),
    notes: ['Contenido exportado según lo que el docente autorizó. No incluye preguntas ni notas privadas.'],
    ideas: sum && sum.ideas?.length ? { auto: !!sum.auto && cls.summary_status !== 'revisado', items: sum.ideas.map((i) => i.text) } : null,
    segments: null, footer: null,
  };
  if (C.canReadTranscript(user, cls)) {
    model.segments = all('SELECT * FROM segments WHERE class_id=? ORDER BY seq', cls.id).map((s) => ({ t: fmtT(s.t_ms), text: s.text, edited: !!s.edited }));
    model.footer = 'La transcripción automática puede contener errores y no reemplaza la interpretación en Lengua de Señas Peruana.';
  }
  const LB = { no_entendi: 'No entendí', importante: 'Importante', examen: 'Para el examen' };
  const defs = require('./plus').glossaryOf(cls).filter((x) => x.definition);
  if (defs.length) model.terms = defs;
  if (user.role === 'estudiante') {
    const mk = all(`SELECT m.kind, s.text, s.t_ms FROM phrase_marks m JOIN segments s ON s.id=m.segment_id WHERE m.class_id=? AND m.user_id=? ORDER BY s.seq`, cls.id, user.id);
    if (mk.length) model.marks = mk.map((x) => ({ t: fmtT(x.t_ms), label: LB[x.kind], text: x.text }));
  }
  const name = `incluaula-${cls.title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 40)}.${fmt.ext}`;
  audit(user.id, 'clase.exportada', `#${cls.id} (${fmt.ext})`);
  return { __raw: true, body: fmt.build(model), headers: { 'Content-Type': fmt.mime, 'Content-Disposition': `attachment; filename="${name}"` } };
});
