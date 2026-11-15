// Revisión de una clase finalizada: resumen revisable, transcripción, Mapa de comprensión (plus),
// Repaso dirigido (plus), actividades, preguntas, material y publicación.
import { S, h, icon, api, go, toast, fail, statusPill, fmtT, fmtDateTime, ago, store, clear, modal, confirmBox, download, $, archiveClass, deleteClassModal } from './core.js';
import { page, loading, empty } from './shell.js';
import { createTranscript } from './transcript.js';
import { createMarks, loadTerms, glossaryEditor, topMarksCard, myMarksView } from './plus.js';

export async function reviewView(info) {
  const c0 = info.class; const id = c0.id; const isT = info.mode === 'teacher';
  page(c0.course, loading());
  let c = (await api.get(`/api/classes/${id}`)).class;
  const canText = isT || c.published === 'completo';
  const st = { tab: new URLSearchParams(location.hash.split('?')[1] || '').get('seg') ? 'transcripcion' : store.get('incluaula_rtab', 'resumen') };
  const cache = {};
  let T = null;

  const tabsDef = () => [['resumen', 'Resumen', 'bulb', true], ['transcripcion', 'Transcripción', 'text', canText], ['mapa', 'Mapa de comprensión', 'target', true], ['repaso', 'Repaso dirigido', 'zap', canText], ['actividades', 'Actividades', 'list', true], ['preguntas', 'Preguntas', 'help', true], ['material', 'Material', 'file', true], ['marcas', 'Mis marcas', 'star', !isT && canText], ['notas', 'Mis notas', 'pencil', !isT && canText]].filter((t) => t[3]);
  const tabsEl = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Secciones de la clase' }); const panel = h('div', { class: 'tabpanel', role: 'tabpanel' });
  function drawTabs() { clear(tabsEl); tabsDef().forEach(([k, l, ic]) => tabsEl.append(h('button', { class: 'tab', role: 'tab', 'aria-selected': st.tab === k, onclick: () => { st.tab = k; store.set('incluaula_rtab', k); drawTabs(); drawPanel(); } }, icon(ic), l))); }
  async function drawPanel() {
    if (!tabsDef().find((t) => t[0] === st.tab)) st.tab = 'resumen';
    clear(panel).append(loading());
    try { const out = await ({ resumen: tabSummary, transcripcion: tabTranscript, mapa: tabMap, repaso: tabReview, actividades: tabActs, preguntas: tabQs, material: tabMats, marcas: tabMarks, notas: tabNotes })[st.tab](); clear(panel).append(...[].concat(out).flat(Infinity).filter((x) => x != null && x !== false)); if (st.tab === 'transcripcion') { const sg = new URLSearchParams(location.hash.split('?')[1] || '').get('seg'); if (sg && T) setTimeout(() => T.scrollToSeq(sg), 250); } }
    catch (x) { clear(panel).append(h('div', { class: 'notice danger' }, icon('alert'), x.message)); }
  }

  // ---------- Resumen
  async function tabSummary() {
    const r = await api.get(`/api/classes/${id}/summary`).catch((e) => ({ error: e }));
    const sum = r.summary; const status = r.status;
    const badge = status === 'revisado' ? h('span', { class: 'chip' }, icon('check'), 'Revisado por el docente') : h('span', { class: 'chip amber' }, icon('alert'), 'Automático · sin revisar');
    const ins = canText ? await api.get(`/api/classes/${id}/insights`).catch(() => null) : null;
    const out = [];
    if (isT) out.push(publishCard());
    out.push(h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, icon('bulb'), 'Ideas principales'), sum ? badge : null),
      !sum || !sum.ideas.length ? empty('bulb', 'Aún no hay resumen', isT ? 'No hubo texto suficiente. Puedes escribir las ideas tú mismo.' : 'El docente no publicó un resumen.', isT ? h('button', { class: 'btn', onclick: () => editSummary([]) }, icon('plus'), 'Escribir resumen') : null)
        : h('div', { class: 'col' }, !sum.auto ? null : h('p', { class: 'small muted' }, 'Estas ideas las generó IncluAula a partir de la transcripción. Cada una conserva el vínculo con el fragmento de origen.'),
          h('ol', { class: 'steps-help' }, sum.ideas.map((i) => h('li', {}, h('div', {}, h('p', {}, i.text), canText && i.segment_id ? h('button', { class: 'btn tiny-link', onclick: () => { st.tab = 'transcripcion'; drawTabs(); drawPanel().then(() => T && T.rows.size && jumpToSeg(i.segment_id)); } }, 'Ver fragmento de origen') : null)))),
          isT ? h('div', { class: 'row wrap' }, h('button', { class: 'btn', onclick: () => editSummary(sum.ideas) }, icon('pencil'), 'Revisar y editar'), h('button', { class: 'btn ghost', onclick: async () => { if (await confirmBox('¿Regenerar el resumen?', 'Se reemplazará el resumen actual por uno nuevo generado automáticamente.', 'Regenerar')) { await api.post(`/api/classes/${id}/summary/generate`); drawPanel(); } } }, icon('refresh'), 'Regenerar')) : null)));
    if (ins && ins.keywords.length) out.push(h('div', { class: 'card mt' }, h('div', { class: 'card-h' }, h('h3', {}, 'Palabras clave')), h('div', { class: 'row wrap', style: { gap: '8px' } }, ins.keywords.map((k) => h('span', { class: 'chip' }, `# ${k.term}`, h('small', { style: { opacity: .7 } }, ` ×${k.count}`))))));
    out.push(h('p', { class: 'tiny muted mt' }, 'La transcripción y el resumen automáticos pueden contener errores y no reemplazan la interpretación en Lengua de Señas Peruana ni los ajustes razonables que cada persona necesite.'));
    return out;
  }
  const jumpToSeq = (seq) => T && T.scrollToSeq(seq);
  async function jumpToSeg(segId) { const row = [...T.rows.values()].find((r) => r.seg.id === segId); row && T.scrollToSeq(row.seg.seq); }
  function editSummary(ideas) {
    const list = ideas.map((i) => ({ ...i })); const box = h('div', { class: 'col' });
    const draw = () => { clear(box); list.forEach((i, n) => { const ta = h('textarea', { class: 'input', maxlength: 400, style: { minHeight: '64px' }, 'aria-label': `Idea ${n + 1}`, value: i.text, oninput: (e) => { i.text = e.target.value; } }); box.append(h('div', { class: 'row', style: { alignItems: 'flex-start' } }, h('div', { class: 'grow' }, ta), h('button', { class: 'btn ghost icon sm', 'aria-label': 'Quitar idea', onclick: () => { list.splice(n, 1); draw(); } }, icon('trash')))); }); box.append(h('button', { class: 'btn ghost sm', style: { alignSelf: 'flex-start' }, onclick: () => { list.push({ text: '' }); draw(); } }, icon('plus'), 'Agregar idea')); };
    draw();
    const m = modal('Revisar el resumen', h('div', { class: 'col' }, h('p', { class: 'small muted' }, 'Corrige lo que haga falta. Al guardar, el resumen deja de estar marcado como automático.'), box), { wide: true, actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'), h('button', { class: 'btn', onclick: async () => { try { await api.put(`/api/classes/${id}/summary`, { ideas: list.filter((i) => i.text.trim()) }); m.close(); toast('Resumen revisado y guardado', 'ok'); drawPanel(); } catch (x) { fail(x); } } }, 'Guardar y marcar como revisado')] });
  }
  function publishCard() {
    const labels = { ninguno: ['Sin publicar', 'Solo tú ves esta clase.'], resumen: ['Solo el resumen', 'Los estudiantes ven el resumen, el mapa y el material.'], completo: ['Resumen y transcripción', 'Los estudiantes ven todo, pueden buscar, exportar y usar el repaso dirigido.'] };
    return h('div', { class: `card mb ${c.published === 'ninguno' ? '' : 'tint'}` }, h('div', { class: 'row between wrap' }, h('div', {}, h('div', { class: 'row' }, h('h3', {}, 'Publicación'), h('span', { class: `chip ${c.published === 'ninguno' ? 'amber' : ''}` }, labels[c.published][0])), h('p', { class: 'small muted' }, labels[c.published][1], ' Finalizar la clase no publica nada por sí solo.')), h('button', { class: 'btn', onclick: publishModal }, icon('send'), c.published === 'ninguno' ? 'Publicar…' : 'Cambiar publicación')));
  }
  function publishModal() {
    let mode = c.published; const rev = h('input', { type: 'checkbox', checked: c.summary_status === 'revisado' });
    const opts = [['ninguno', 'No publicar todavía', 'Nadie más lo ve.'], ['resumen', 'Publicar solo el resumen', 'Sin transcripción: ideal si hubo mucho error de audio.'], ['completo', 'Publicar resumen y transcripción', 'Permite repasar, buscar, exportar y el repaso dirigido.']];
    const box = h('div', { class: 'col' }, opts.map(([v, t, d]) => h('label', { class: 'opt', style: { alignItems: 'flex-start' } }, h('input', { type: 'radio', name: 'pm', checked: mode === v, onchange: () => { mode = v; rw.hidden = v === 'ninguno' || c.summary_status === 'revisado'; } }), h('span', {}, h('b', {}, t), h('br'), h('span', { class: 'small muted' }, d)))));
    const rw = h('label', { class: 'check', hidden: mode === 'ninguno' || c.summary_status === 'revisado' }, rev, h('span', { class: 'small' }, 'Revisé el resumen automático y puedo publicarlo.'));
    const m = modal('Publicar la clase', h('div', { class: 'col' }, box, rw), { actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'), h('button', { class: 'btn', onclick: async () => { try { const r = await api.post(`/api/classes/${id}/publish`, { mode, reviewed: rev.checked }); c = r.class; m.close(); toast(mode === 'ninguno' ? 'La clase quedó sin publicar' : 'Publicado. Los estudiantes ya pueden verlo.', 'ok'); drawHead(); drawPanel(); } catch (x) { if (x.status === 409) toast('Marca que revisaste el resumen o edítalo antes de publicarlo.', 'err'); else fail(x); } } }, 'Guardar')] });
  }

  // ---------- Transcripción
  async function tabTranscript() {
    if (!cache.segs) cache.segs = (await api.get(`/api/classes/${id}/segments`)).segments;
    if (!cache.marks) { cache.marks = createMarks(id, (sg) => T && T.refresh(sg.id)); if (!isT) await cache.marks.load(); }
    const glBtn = isT ? h('button', { class: 'btn ghost sm', title: 'Términos técnicos del curso', onclick: async () => glossaryEditor(id, await loadTerms(id), (t) => { cache.terms = t; T.setTerms(t); }) }, icon('book'), 'Términos') : null;
    T = createTranscript({ tall: true, follow: false, tools: [glBtn].filter(Boolean), marksOf: isT ? null : (sg) => cache.marks.kinds(sg.id), actions: (seg) => isT ? [h('button', { class: 'btn ghost icon sm', 'aria-label': 'Corregir', title: 'Corregir fragmento', onclick: () => editSeg(seg) }, icon('pencil'))]
      : [...cache.marks.buttons(seg), h('button', { class: 'btn ghost icon sm', 'aria-label': 'Guardar marcador', title: 'Guardar marcador', onclick: async () => { try { await api.post(`/api/classes/${id}/notes`, { kind: 'marcador', segment_id: seg.id, text: '' }); toast('Marcador guardado', 'ok'); delete cache.notes; } catch (x) { fail(x); } } }, icon('star'))] });
    T.setAll(cache.segs);
    if (!cache.terms) cache.terms = await loadTerms(id);
    T.setTerms(cache.terms);
    return T.el;
  }
  function editSeg(seg) {
    const ta = h('textarea', { class: 'input', maxlength: 600, value: seg.text, style: { minHeight: '110px' } });
    const m = modal('Corregir fragmento', h('div', { class: 'col' }, h('p', { class: 'small muted' }, 'El texto original se conserva y el fragmento quedará marcado como «editado».'), ta), { actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'), h('button', { class: 'btn', onclick: async () => { try { await api.patch(`/api/segments/${seg.id}`, { text: ta.value }); T.update(seg.id, ta.value); const cs = cache.segs.find((x) => x.id === seg.id); if (cs) { cs.text = ta.value; cs.edited = true; } m.close(); toast('Fragmento corregido', 'ok'); } catch (x) { fail(x); } } }, 'Guardar')] });
  }

  // ---------- Mapa de comprensión (plus)
  async function tabMap() {
    const mk = isT ? await topMarksCard(id) : null;
    const base = await tabMapInner();
    return [mk, base];
  }
  async function tabMapInner() {
    const { report: r } = await api.get(`/api/classes/${id}/pulse`);
    const total = r.totals; const momKeys = new Set(r.moments.map((m) => Math.floor(m.t_ms / 60e3)));
    if (!total.lost && !total.ok) return empty('target', 'Esta clase no recibió señales de comprensión', 'El Pulso de Comprensión se llena cuando los estudiantes tocan «Me perdí», «Repite» o «Entendido» durante la clase en vivo.');
    const top = [...r.moments].sort((a, b) => b.students - a.students)[0];
    const sel = h('div', { class: 'mt' });
    const cols = r.minutes.map((b) => h('button', { class: `col${momKeys.has(b.minute) ? ' mom' : ''}`, style: { background: 'none', border: 0, padding: 0 }, 'aria-label': `Minuto ${b.minute + 1}: ${b.lost} señales de apoyo y ${b.ok} de entendimiento`, title: `Minuto ${b.minute + 1}: ${b.lost} necesitaron apoyo · ${b.ok} entendieron`,
      onclick: () => { const ms = r.moments.filter((m) => Math.floor(m.t_ms / 60e3) === b.minute); clear(sel).append(h('div', { class: 'notice info' }, icon('clock'), h('div', {}, h('b', {}, `Minuto ${b.minute + 1}`), ` · ${b.lost} señales de apoyo, ${b.ok} de «entendido».`, ms.map((m) => h('p', { class: 'small', style: { marginTop: '6px' } }, m.text ? `Confusión: «${m.text}»` : `Confusión de ${m.students} personas`))))); } },
      h('i', { class: 'lost', style: { height: `${(100 * b.lost) / r.max * 0.9}%` } }), h('i', { class: 'okb', style: { height: `${(100 * b.ok) / r.max * 0.9}%` } })));
    return [
      h('div', { class: 'grid g4 mb' }, [['Claridad de la clase', total.clarity == null ? '—' : `${total.clarity}%`, 'smile'], ['Momentos de confusión', r.moments.length, 'target'], ['Señales de apoyo', total.lost, 'lost'], ['Señales de «entendido»', total.ok, 'check']].map(([l, v, ic]) => h('div', { class: 'card pad-sm stat' }, h('span', { class: 'row', style: { gap: '6px' } }, icon(ic), l), h('b', {}, v)))),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, icon('chart'), 'Mapa de comprensión por minuto')), h('p', { class: 'small muted mb' }, 'Cada columna es un minuto de clase. Toca una para ver qué pasó. Los puntos ámbar marcan momentos de confusión del grupo. Todo es anónimo y agregado.'),
        h('div', { class: 'heat', role: 'group', 'aria-label': 'Mapa de calor de comprensión' }, cols), h('div', { class: 'heat-x', 'aria-hidden': 'true' }, r.minutes.map((b) => h('span', {}, b.minute % 2 === 0 ? b.minute + 1 : ''))),
        h('div', { class: 'legend' }, h('span', {}, h('i', { style: { background: '#E4572E' } }), 'Necesitaron apoyo'), h('span', {}, h('i', { style: { background: '#2F9E7A' } }), 'Entendieron'), h('span', {}, h('i', { style: { background: 'var(--amber)', borderRadius: '50%' } }), 'Momento de confusión')), sel),
      top ? h('div', { class: 'notice mt' }, icon('bulb'), h('div', {}, h('b', {}, isT ? 'Sugerencia para tu próxima clase: ' : 'Lo más difícil para el grupo: '), top.text ? `«${top.text}»` : `el minuto ${fmtT(top.t_ms)}`, ` (${top.students} personas). `, isT ? 'Vale la pena retomar esta idea con un ejemplo al inicio.' : 'Lo encuentras en tu repaso dirigido.')) : null,
      r.moments.length ? h('div', { class: 'list mt' }, r.moments.map((m) => h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, `Minuto ${fmtT(m.t_ms)} · ${m.students} personas`)), m.text ? h('p', { class: 'small' }, `«${m.text}»`) : h('p', { class: 'small muted' }, 'La transcripción no está publicada.'), m.seq && canText ? h('button', { class: 'btn ghost sm mt', onclick: () => { st.tab = 'transcripcion'; drawTabs(); drawPanel().then(() => T && T.scrollToSeq(m.seq)); } }, 'Ver en la transcripción') : null))) : null,
    ];
  }

  // ---------- Repaso dirigido (plus)
  async function tabReview() {
    const r = await api.get(`/api/classes/${id}/review`);
    const key = `incluaula_quiz_${id}_${S.user.id}`; const score = store.get(key, {});
    if (!r.items.length) return empty('zap', 'No hay fragmentos para repasar', 'Nadie marcó «Me perdí» en esta clase. ¡Buena señal! Revisa el resumen para repasar.');
    const prog = h('div', { class: 'chip' }); const upd = () => { const done = Object.keys(score).length, ok = Object.values(score).filter(Boolean).length; clear(prog).append(icon('check'), `${ok} de ${r.items.filter((i) => i.quiz).length} respondidas bien`); }; upd();
    return [h('div', { class: 'card tint mb' }, h('div', { class: 'row between wrap' }, h('div', {}, h('h3', {}, 'Tu repaso dirigido'), h('p', { class: 'small muted' }, isT ? 'Así lo ven tus estudiantes: los momentos donde el grupo se perdió y los que cada uno marcó.' : 'IncluAula armó este repaso con los momentos donde el grupo se perdió y los que tú marcaste.')), prog)),
      h('div', { class: 'list' }, r.items.map((it) => {
        const q = it.quiz; const fb = h('div', {});
        return h('article', { class: 'card' }, h('div', { class: 'row between wrap mb' }, h('div', { class: 'row' }, h('span', { class: `chip ${it.origin === 'grupo' ? 'amber' : ''}` }, it.origin === 'grupo' ? `El grupo se perdió aquí (${it.students})` : 'Tú marcaste este momento'), h('span', { class: 'chip line' }, icon('clock'), fmtT(it.t_ms))), h('button', { class: 'btn ghost sm', onclick: () => { st.tab = 'transcripcion'; drawTabs(); drawPanel().then(() => T && T.scrollToSeq(it.seq)); } }, 'Ir a la transcripción')),
          h('div', { class: 'col', style: { gap: '6px', fontSize: 'var(--read-size)' } }, it.context.map((x) => h('p', { style: x.seq === it.seq ? { fontWeight: 650, borderLeft: '4px solid var(--amber)', paddingLeft: '12px' } : { color: 'var(--muted)', fontSize: '.85em' } }, x.text))),
          q ? h('div', { class: 'mt' }, h('p', { class: 'lbl mb' }, '✍️ Autoevaluación: completa la idea'), h('p', { class: 'mb', style: { fontSize: '1.05rem' } }, q.text), h('div', { class: 'grid g2' }, q.options.map((o, i) => h('button', { class: 'opt', onclick: (e) => { const good = i === q.answer; [...e.currentTarget.parentNode.children].forEach((b, k) => { b.disabled = true; b.classList.toggle('good', k === q.answer); if (k === i && !good) b.classList.add('bad'); }); score[it.segment_id] = good; store.set(key, score); upd(); clear(fb).append(h('div', { class: `notice ${good ? 'info' : ''} mt` }, icon(good ? 'check' : 'bulb'), good ? '¡Correcto! Esa es la idea.' : `La palabra era «${q.options[q.answer]}». Léelo de nuevo en voz alta.`)); } }, o))), fb) : null);
      })),
      r.keywords.length ? h('div', { class: 'card mt' }, h('h3', { class: 'mb' }, 'Para llevarte'), h('div', { class: 'row wrap', style: { gap: '8px' } }, r.keywords.map((k) => h('span', { class: 'chip' }, '# ' + k.term)))) : null];
  }

  // ---------- Actividades, preguntas, material, notas
  async function tabActs() {
    const { activities } = await api.get(`/api/classes/${id}/activities`);
    if (!activities.length) return empty('list', 'Sin actividades', 'No hubo actividades breves en esta clase.');
    return h('div', { class: 'list' }, activities.map((a) => { const r = a.results; const showRes = r && (isT || a.shared);
      return h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, a.kind === 'comprension' ? 'Comprobación' : a.kind), h('span', { class: 'chip line' }, r ? `${r.total} respuestas` : '')), h('p', { class: 'strong mb' }, a.prompt),
        showRes && r.counts ? a.options.map((o, i) => { const n = r.counts[i] || 0; return h('div', { class: 'bar-row' }, h('span', {}, (a.correct === i ? '✓ ' : '') + o), h('div', { class: 'b' }, h('i', { style: { width: `${r.total ? (100 * n) / r.total : 0}%` } })), h('b', {}, n)); }) : null,
        showRes && r.texts ? r.texts.slice(0, 15).map((t) => h('p', { class: 'small item', style: { padding: '6px 10px', marginTop: '6px' } }, t)) : null, !showRes ? h('p', { class: 'small muted' }, 'El docente no compartió los resultados.') : null); }));
  }
  async function tabQs() {
    const r = await api.get(`/api/classes/${id}/questions`).catch(() => ({ questions: [], shared: [] }));
    const mine = r.questions; const shared = r.shared || [];
    if (!mine.length && !shared.length) return empty('help', 'Sin preguntas', isT ? 'Nadie envió preguntas en esta clase.' : 'No hay preguntas ni respuestas compartidas.');
    return [shared.length ? h('div', { class: 'mb' }, h('h3', { class: 'mb' }, 'Respuestas compartidas con el grupo'), h('div', { class: 'list' }, shared.map((s) => h('div', { class: 'item' }, h('p', { class: 'strong small' }, s.text), h('p', { class: 'small mt' }, s.answer))))) : null,
      mine.length ? h('div', {}, h('h3', { class: 'mb' }, isT ? 'Todas las preguntas (privadas)' : 'Mis preguntas'), h('div', { class: 'list' }, mine.map((q) => h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, `${q.author ? q.author + ' · ' : ''}${ago(q.created_at)}`), h('span', { class: 'chip line' }, q.status)), h('p', { class: 'strong small' }, q.text), q.answer ? h('p', { class: 'small mt' }, 'Respuesta: ' + q.answer) : null)))) : null];
  }
  async function tabMats() {
    const { materials } = await api.get(`/api/classes/${id}/materials`);
    return materials.length ? h('div', { class: 'list' }, materials.map((m) => h('a', { class: 'item row', href: m.kind === 'enlace' ? m.url : `/api/materials/${m.id}/download`, target: '_blank', rel: 'noopener noreferrer', style: { textDecoration: 'none', color: 'inherit' } }, icon(m.kind === 'enlace' ? 'link' : 'file'), h('div', { class: 'grow' }, h('div', { class: 'strong small' }, m.title), h('div', { class: 'tiny muted' }, m.kind === 'enlace' ? new URL(m.url).hostname : `${m.filename} · ${(m.size / 1024).toFixed(0)} KB`)), icon('arrow-r')))) : empty('file', 'Sin material', 'El docente no compartió material en esta clase.');
  }
  async function tabMarks() {
    if (!cache.segs) cache.segs = (await api.get(`/api/classes/${id}/segments`)).segments;
    return myMarksView(id, cache.segs);
  }
  async function tabNotes() {
    const { notes } = await api.get(`/api/classes/${id}/notes`);
    return notes.length ? h('div', { class: 'list' }, notes.map((n) => h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, n.kind === 'marcador' ? '🔖 Marcador' : '📝 Nota'), h('button', { class: 'btn ghost icon sm', 'aria-label': 'Borrar', onclick: async () => { await api.del(`/api/notes/${n.id}`); drawPanel(); } }, icon('trash'))), n.text ? h('p', { class: 'small' }, n.text) : null, n.fragment ? h('p', { class: 'frag small' }, n.fragment) : null))) : empty('pencil', 'Sin notas en esta clase', 'Marca fragmentos con la estrella desde la transcripción.');
  }

  function exportMenu() {
    const opts = [['docx', 'Word (.docx)'], ['pdf', 'PDF (.pdf)'], ['txt', 'Texto (.txt)'], ['md', 'Markdown (.md)']];
    const d = h('details', { class: 'menu-exp' }, h('summary', { class: 'btn ghost' }, icon('download'), 'Exportar'),
      h('div', { class: 'menu-exp-list' }, ...opts.map(([f, l]) => h('a', { href: `/api/classes/${id}/export?format=${f}`, download: '', onclick: () => setTimeout(() => d.removeAttribute('open'), 100) }, l))));
    return d;
  }
  // ---------- cabecera
  const head = h('div', {});
  function drawHead() {
    clear(head).append(h('div', { class: 'class-h' }, h('div', {}, h('div', { class: 'tiny muted strong', style: { textTransform: 'uppercase', letterSpacing: '.05em' } }, `${c.course} · ${c.teacher}`), h('h1', {}, c.title), h('p', { class: 'small muted' }, `${fmtDateTime(c.started_at)} · ${c.ended_at && c.started_at ? Math.round((c.ended_at - c.started_at) / 60e3) : 0} min`)),
      h('div', { class: 'row wrap no-print' }, statusPill(c.status), canText || c.published !== 'ninguno' || isT ? exportMenu() : null,
        h('button', { class: 'btn ghost', onclick: () => { const prev = st.tab; st.tab = 'resumen'; drawPanel().then(() => { print(); }); } }, icon('print'), 'Imprimir / PDF'),
        isT ? (c.archived
          ? [h('button', { class: 'btn ghost', onclick: async () => { if (await archiveClass(c, false)) { c.archived = false; drawHead(); } } }, icon('archive'), 'Restaurar'), h('button', { class: 'btn ghost', onclick: () => deleteClassModal(c, () => go('#/historial')) }, icon('trash'), 'Eliminar definitivamente')]
          : h('button', { class: 'btn ghost', title: 'Archivar esta clase', onclick: async () => { if (await archiveClass(c, true)) go('#/historial'); } }, icon('archive'), 'Archivar')) : null)));
  }
  drawHead();
  page(c.course, h('div', {}, head, tabsEl, panel));
  drawTabs(); drawPanel();
}
