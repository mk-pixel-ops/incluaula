// Páginas generales: inicio, clases, historial, alertas personales, notas, accesibilidad y configuración.
import { S, h, icon, api, go, route, render, archiveClass, deleteClassModal, toast, fail, modal, confirmBox, statusPill, fmtDate, fmtDateTime, fmtT, ago, highlight, download, copy, debounce, store, prefs, savePrefs, DEFAULT_PREFS, applyPrefs, clear, vibrate, $, initials } from './core.js';
import { page, tools, loading, empty, refreshAlerts, logout } from './shell.js';

// ---------------------------------------------------------------- utilidades
export function classCard(c) {
  const live = ['en_espera', 'en_vivo', 'pausada'].includes(c.status);
  const isT = S.user.role === 'docente';
  const href = `#/clase/${c.id}`;
  const fresh = c.published !== 'ninguno' && c.published_at && c.published_at > store.get('incluaula_seen_pub', 0);
  return h('article', { class: 'card pad-sm col', style: { gap: '10px' } },
    h('div', { class: 'row between' }, statusPill(c.status), c.suspended ? h('span', { class: 'chip danger', title: c.suspend_reason || 'Suspendida por el administrador' }, 'Suspendida') : c.archived ? h('span', { class: 'chip line' }, 'Archivada') : null, fresh && !isT ? h('span', { class: 'chip amber' }, 'Nuevo') : c.published !== 'ninguno' && isT ? h('span', { class: 'chip' }, c.published === 'completo' ? 'Publicada' : 'Solo resumen') : null),
    h('div', {}, h('div', { class: 'tiny muted strong', style: { textTransform: 'uppercase', letterSpacing: '.05em' } }, c.course), h('h3', { style: { marginTop: '2px' } }, c.title)),
    h('div', { class: 'row wrap small muted' }, h('span', { class: 'row', style: { gap: '4px' } }, icon('clock'), fmtDateTime(c.started_at || c.scheduled_at || c.created_at)),
      isT ? h('span', { class: 'row', style: { gap: '4px' } }, icon('users'), `${c.students}`) : h('span', {}, c.teacher), c.segments ? h('span', {}, `${c.segments} fragmentos`) : null),
    isT && live ? h('div', { class: 'row small' }, 'Código ', h('b', { style: { fontFamily: 'var(--mono)', letterSpacing: '.08em' } }, c.code)) : null,
    c.suspended && isT ? h('p', { class: 'tiny', style: { color: 'var(--danger)' } }, `El administrador suspendió esta clase. Motivo: ${c.suspend_reason || 'sin detalle'}`) : null,
    h('div', { class: 'row wrap', style: { marginTop: 'auto', gap: '6px' } },
      h('a', { class: `btn ${live ? '' : 'soft'} sm`, href }, live ? (isT ? 'Abrir sala' : c.access === 'waiting' ? 'Sala de espera' : 'Entrar a la clase') : 'Ver clase', icon('arrow-r')),
      isT && !live && !c.archived ? h('button', { class: 'btn ghost sm', title: 'Archivar', onclick: async () => { if (await archiveClass(c, true)) render(); } }, icon('archive'), 'Archivar') : null,
      isT && c.archived ? h('button', { class: 'btn ghost sm', onclick: async () => { if (await archiveClass(c, false)) render(); } }, icon('archive'), 'Restaurar') : null,
      isT && c.archived ? h('button', { class: 'btn ghost sm', onclick: () => deleteClassModal(c, render) }, icon('trash'), 'Eliminar') : null));
}

function joinCard() {
  const inp = h('input', { class: 'input', placeholder: 'Código de la clase (ABC-234)', maxlength: 10, 'aria-label': 'Código de la clase', style: { fontFamily: 'var(--mono)', letterSpacing: '.1em', textTransform: 'uppercase' } });
  const go2 = async (e) => { e.preventDefault(); try { const r = await api.post('/api/classes/join', { code: inp.value }); go(`#/clase/${r.class.id}`); } catch (x) { fail(x); } };
  return h('form', { class: 'card tint row wrap', onsubmit: go2 }, h('div', { class: 'row', style: { flex: '1 1 150px' } }, icon('qr'), h('div', {}, h('h3', {}, 'Unirme a una clase'), h('p', { class: 'small muted' }, 'Pide el código al docente o escanea su QR'))), h('div', { style: { flex: '1 1 220px' } }, inp), h('button', { class: 'btn' }, 'Entrar'));
}

// ---------------------------------------------------------------- Inicio
async function home() {
  page('Inicio', loading());
  const { classes: all0 } = await api.get('/api/classes');
  const classes = all0.filter((c) => !c.archived);
  const u = S.user; const name = u.alias || u.name;
  const live = classes.filter((c) => ['en_espera', 'en_vivo', 'pausada'].includes(c.status));
  const done = classes.filter((c) => c.status === 'finalizada');
  const out = [h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, `Hola, ${name} 👋`), h('p', {}, u.role === 'docente' ? 'Prepara tu clase y deja que IncluAula se encargue de que nadie pierda una palabra.' : 'Aquí tienes tus clases y lo nuevo que te espera.')),
    u.role === 'docente' ? h('button', { class: 'btn lg', onclick: () => newClassModal() }, icon('plus'), 'Nueva clase') : null)];
  if (u.role === 'docente') {
    out.push(h('div', { class: 'grid g4 mb' },
      [['En vivo ahora', live.filter((c) => c.status === 'en_vivo').length, 'mic'], ['Salas abiertas', live.length, 'users'], ['Clases dadas', done.length, 'book'], ['Publicadas', done.filter((c) => c.published !== 'ninguno').length, 'check']]
        .map(([l, v, ic]) => h('div', { class: 'card pad-sm stat' }, h('span', { class: 'row', style: { gap: '6px' } }, icon(ic), l), h('b', {}, v)))));
  } else out.push(joinCard());
  if (live.length) out.push(h('h2', { class: 'mt mb' }, 'En curso'), h('div', { class: 'auto-grid' }, live.map(classCard)));
  if (done.length) out.push(h('h2', { class: 'mt mb' }, u.role === 'docente' ? 'Clases recientes' : 'Contenido publicado'), h('div', { class: 'auto-grid' }, done.slice(0, 6).map(classCard)));
  if (!classes.length) out.push(empty('book', u.role === 'docente' ? 'Aún no tienes clases' : 'Todavía no te has unido a ninguna clase', u.role === 'docente' ? 'Crea la primera y comparte el código con tu grupo.' : 'Cuando entres a una clase con código, aparecerá aquí.', u.role === 'docente' ? h('button', { class: 'btn', onclick: () => newClassModal() }, icon('plus'), 'Crear clase') : null));
  page('Inicio', out);
  store.set('incluaula_seen_pub', Date.now());
  refreshAlerts();
}

// ---------------------------------------------------------------- Clases
async function classes() {
  page(S.user.role === 'docente' ? 'Mis clases' : 'Mis clases', loading());
  const { classes: all1 } = await api.get('/api/classes');
  const list = all1.filter((c) => !c.archived); const arch = all1.filter((c) => c.archived);
  const isT = S.user.role === 'docente';
  const byCourse = new Map(); list.forEach((c) => { if (!byCourse.has(c.course)) byCourse.set(c.course, []); byCourse.get(c.course).push(c); });
  page('Mis clases', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Mis clases'), h('p', {}, isT ? 'Crea, abre y revisa tus sesiones.' : 'Clases a las que te uniste.')), isT ? h('button', { class: 'btn', onclick: () => newClassModal() }, icon('plus'), 'Nueva clase') : null),
    isT ? null : joinCard(),
    list.length ? [...byCourse].map(([course, cs]) => h('section', { class: 'mt' }, h('h2', { class: 'mb' }, course), h('div', { class: 'auto-grid' }, cs.map(classCard)))) : empty('users', 'No hay clases todavía', isT ? 'Empieza creando una.' : 'Únete con un código.', isT ? h('button', { class: 'btn', onclick: () => newClassModal() }, 'Nueva clase') : null),
    isT && arch.length ? h('details', { class: 'mt card pad-sm', open: false }, h('summary', { class: 'strong', style: { cursor: 'pointer' } }, `Clases archivadas (${arch.length})`), h('p', { class: 'small muted mb' }, 'No se ven en tus listas ni para los estudiantes. Puedes restaurarlas o eliminarlas definitivamente.'), h('div', { class: 'auto-grid' }, arch.map(classCard))) : null);
}

export async function newClassModal() {
  const { courses } = await api.get('/api/courses');
  const sel = h('select', { class: 'input', id: 'nc-course' }, courses.map((c) => h('option', { value: c.id }, c.name)), h('option', { value: '' }, '➕ Nuevo curso…'));
  const cname = h('input', { class: 'input', id: 'nc-cname', placeholder: 'Nombre del curso', hidden: !!courses.length });
  const title = h('input', { class: 'input', id: 'nc-title', placeholder: 'Ej. Casos de uso y actores', required: true });
  const vocab = h('textarea', { class: 'input', id: 'nc-vocab', placeholder: 'Palabras que el reconocedor suele confundir: términos técnicos, nombres propios…', style: { minHeight: '70px' } }, courses[0]?.vocab || '');
  sel.onchange = () => { cname.hidden = sel.value !== ''; const c = courses.find((x) => String(x.id) === sel.value); vocab.value = c ? c.vocab : ''; };
  const approve = h('input', { type: 'checkbox' });
  const guests = h('select', { class: 'input', id: 'nc-guests' }, [['sala_espera', 'Invitados con sala de espera (recomendado)'], ['abierto', 'Invitados entran directo'], ['cerrado', 'Solo personas con cuenta']].map(([v, l]) => h('option', { value: v }, l)));
  const m = modal('Nueva clase', h('form', { class: 'col', id: 'ncform', onsubmit: async (e) => {
    e.preventDefault();
    try { const r = await api.post('/api/classes', { course_id: sel.value || undefined, course_name: cname.value, title: title.value, vocab: vocab.value, guests: guests.value, approve: approve.checked }); m.close(); toast('Clase creada. El micrófono sigue apagado hasta que tú lo actives.', 'ok'); go(`#/clase/${r.class.id}`); } catch (x) { fail(x); }
  } },
    h('div', { class: 'field' }, h('label', { for: 'nc-course' }, 'Curso'), sel, cname),
    h('div', { class: 'field' }, h('label', { for: 'nc-title' }, 'Título de la clase'), title),
    h('div', { class: 'field' }, h('label', { for: 'nc-vocab' }, 'Vocabulario del curso (opcional)'), vocab, h('span', { class: 'hint' }, 'IncluAula da más peso a estas palabras al sacar palabras clave e ideas principales.')),
    h('div', { class: 'field' }, h('label', { for: 'nc-guests' }, 'Ingreso de invitados'), guests),
    h('label', { class: 'check' }, approve, 'Yo apruebo también a los estudiantes con cuenta (sala de espera para todos)')),
  { actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'), h('button', { class: 'btn', type: 'submit', form: 'ncform' }, 'Crear clase')] });
}

// ---------------------------------------------------------------- Historial
async function history() {
  const input = h('input', { class: 'input', type: 'search', placeholder: 'Buscar una palabra en todas tus clases…', 'aria-label': 'Buscar en el historial', style: { paddingLeft: '44px' } });
  const box = h('div', {});
  const run = async () => {
    const q = input.value.trim(); clear(box).append(loading());
    const r = await api.get(`/api/history?q=${encodeURIComponent(q)}`);
    clear(box);
    if (q && r.hits.length) box.append(h('h2', { class: 'mb' }, `${r.hits.length}${r.hits.length >= 60 ? '+' : ''} coincidencias`), h('div', { class: 'list mb' }, r.hits.map((x) => h('a', { class: 'item', href: `#/clase/${x.class_id}?seg=${x.seq}`, style: { textDecoration: 'none', color: 'inherit' } },
      h('div', { class: 'meta' }, h('span', {}, `${x.course} · ${x.class_title}`), h('span', {}, fmtT(x.t_ms))), h('p', {}, highlight(x.text, q))))));
    if (r.classes.length) box.append(h('h2', { class: 'mb' }, q ? 'Clases relacionadas' : 'Clases finalizadas'), h('div', { class: 'auto-grid' }, r.classes.map((c) => classCard({ ...c, access: 'history', students: 0 }))));
    else if (!r.hits.length) box.append(empty('book', q ? 'Sin resultados' : 'Aún no hay clases en tu historial', q ? 'Prueba con otra palabra.' : S.user.role === 'docente' ? 'Cuando finalices una clase aparecerá aquí.' : 'Verás las clases que tu docente publique.'));
  };
  input.addEventListener('input', debounce(run, 300));
  page('Historial', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Historial'), h('p', {}, 'Repasa clases anteriores y busca cualquier palabra dentro del contenido que puedes ver.'))),
    h('div', { class: 'input-wrap mb' }, icon('search'), input), box);
  await run();
}

// ---------------------------------------------------------------- Mis alertas (RF-17 a RF-21)
async function alerts() {
  page('Mis alertas', loading());
  const [{ rules }, { alerts: hist }] = await Promise.all([api.get('/api/alert-rules'), api.get('/api/alerts')]);
  const rulesBox = h('div', { class: 'auto-grid' });
  const histBox = h('div', { class: 'list' });
  const testIn = h('input', { class: 'input', placeholder: 'Escribe una frase de ejemplo, como la diría tu docente…', 'aria-label': 'Frase de prueba' });
  const testOut = h('div', { class: 'preview', hidden: true });

  const refreshRules = async () => { const r = await api.get('/api/alert-rules'); rules.splice(0, rules.length, ...r.rules); drawRules(); };
  const drawRules = () => {
    clear(rulesBox);
    if (!rules.length) rulesBox.append(empty('bell', 'Aún no tienes alertas', 'Crea una con tu nombre y una palabra como «examen».', h('button', { class: 'btn', onclick: () => ruleModal() }, icon('plus'), 'Crear alerta')));
    rules.forEach((r) => rulesBox.append(h('article', { class: 'card pad-sm col', style: { gap: '10px', opacity: r.active ? 1 : .6 } },
      h('div', { class: 'row between' }, h('h3', {}, r.label), h('label', { class: 'switch', title: r.active ? 'Pausar alerta' : 'Activar alerta' }, h('input', { type: 'checkbox', checked: r.active, 'aria-label': `Alerta ${r.label} activa`, onchange: async (e) => { try { await api.patch(`/api/alert-rules/${r.id}`, { active: e.target.checked }); await refreshRules(); } catch (x) { fail(x); } } }), h('span'))),
      h('div', { class: 'row wrap', style: { gap: '6px' } }, r.terms.map((t) => h('span', { class: 'chip amber' }, t))),
      h('div', { class: 'row wrap tiny muted', style: { gap: '10px' } }, h('span', {}, r.vibrate ? '📳 Vibra' : 'Solo visual'), h('span', {}, r.fuzzy ? 'Tolera errores de voz' : 'Coincidencia exacta'), h('span', {}, `Enfriamiento ${r.cooldown} s`)),
      h('div', { class: 'row', style: { gap: '6px' } }, h('button', { class: 'btn ghost sm', onclick: () => ruleModal(r) }, icon('pencil'), 'Editar'), h('button', { class: 'btn ghost sm', onclick: async () => { if (await confirmBox('¿Eliminar esta alerta?', `Se borrará «${r.label}». Tu historial de avisos se conserva.`, 'Eliminar', true)) { await api.del(`/api/alert-rules/${r.id}`); await refreshRules(); toast('Alerta eliminada'); } } }, icon('trash'), 'Eliminar')))));
  };
  const drawHist = () => {
    clear(histBox);
    if (!hist.length) return histBox.append(empty('bell', 'Sin avisos todavía', 'Cuando alguien diga una de tus palabras en clase, aparecerá aquí.'));
    hist.forEach((a) => histBox.append(h('div', { class: `item ${a.read ? '' : 'hot'}` },
      h('div', { class: 'meta' }, h('span', {}, `${a.label} · ${a.class_title}`), h('span', {}, ago(a.created_at))),
      a.context ? h('p', {}, a.context.slice(0, a.ms), h('mark', {}, a.context.slice(a.ms, a.me)), a.context.slice(a.me)) : h('p', { class: 'muted' }, 'El fragmento ya no está disponible porque el docente no publicó la transcripción.'),
      h('div', { class: 'row wrap mt', style: { gap: '6px' } },
        a.readable ? h('a', { class: 'btn ghost sm', href: `#/clase/${a.class_id}?seg=${a.seq}` }, 'Ver en contexto') : null,
        h('button', { class: 'btn ghost sm', disabled: !a.readable, onclick: async () => { try { await api.patch(`/api/alerts/${a.id}`, { bookmarked: !a.bookmarked }); a.bookmarked = !a.bookmarked; drawHist(); toast(a.bookmarked ? 'Marcador guardado' : 'Marcador quitado'); } catch (x) { fail(x); } } }, icon('star'), a.bookmarked ? 'Quitar marcador' : 'Guardar'),
        a.read ? null : h('button', { class: 'btn soft sm', onclick: async () => { await api.patch(`/api/alerts/${a.id}`, { read: true }); a.read = true; drawHist(); refreshAlerts(); } }, icon('check'), 'Marcar leída')))));
  };
  const runTest = debounce(async () => {
    const text = testIn.value.trim(); if (!text) { testOut.hidden = true; return; }
    const terms = [...new Set(rules.filter((r) => r.active).flatMap((r) => r.terms))];
    if (!terms.length) { clear(testOut).append('Primero crea una alerta para probarla.'); testOut.hidden = false; return; }
    const r = await api.post('/api/alert-rules/test', { terms, text }); testOut.hidden = false; clear(testOut);
    if (r.match) testOut.append(h('div', { class: 'strong mb' }, '✅ Se detectaría: ', h('span', { class: 'chip amber' }, r.matched)), h('p', {}, r.context.slice(0, r.ms), h('mark', {}, r.context.slice(r.ms, r.me)), r.context.slice(r.me)));
    else testOut.append('No se detectaría nada con tus alertas activas en esta frase.');
  }, 350);
  testIn.addEventListener('input', runTest);
  drawRules(); drawHist();
  page('Mis alertas', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Mis alertas'), h('p', {}, 'IncluAula te avisa cuando en clase dicen tu nombre o una palabra importante. Solo tú ves estas reglas.')),
    h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: () => { vibrate(); toast(navigator.vibrate ? 'Si tu celular vibró, la vibración funciona.' : 'Este dispositivo o navegador no admite vibración: usarás el aviso visual.'); } }, icon('vibrate'), 'Probar vibración'), h('button', { class: 'btn', onclick: () => ruleModal() }, icon('plus'), 'Nueva alerta'))),
    h('div', { class: 'notice info mb' }, icon('bulb'), h('div', {}, 'Las alertas son un apoyo, no una garantía: la transcripción automática puede fallar con nombres propios. Por eso el aviso siempre muestra el fragmento y dice «posible mención».')),
    rulesBox,
    h('div', { class: 'card mt' }, h('div', { class: 'card-h' }, h('h3', {}, icon('target'), 'Probar mis alertas')), h('p', { class: 'small muted mb' }, 'Escribe una frase y mira si tus reglas la detectarían, sin esperar a una clase.'), testIn, h('div', { class: 'mt' }, testOut)),
    h('div', { class: 'row between mt mb' }, h('h2', {}, 'Historial de avisos'), hist.some((a) => !a.read) ? h('button', { class: 'btn ghost sm', onclick: async () => { await api.post('/api/alerts/read-all'); hist.forEach((a) => { a.read = true; }); drawHist(); refreshAlerts(); } }, 'Marcar todo como leído') : null), histBox);
  refreshAlerts();

  function ruleModal(r) {
    const label = h('input', { class: 'input', id: 'r-label', value: r?.label || '', placeholder: 'Ej. Mi nombre', required: true, maxlength: 50 });
    const terms = h('textarea', { class: 'input', id: 'r-terms', placeholder: 'Uno por línea o separados por coma:\nCamila\nCami\nTorres' }, r ? r.terms.join('\n') : '');
    const fuzzy = h('input', { type: 'checkbox', checked: r ? r.fuzzy : true }), vib = h('input', { type: 'checkbox', checked: r ? r.vibrate : false });
    const cd = h('input', { class: 'input', type: 'number', min: 0, max: 600, value: r ? r.cooldown : 45, id: 'r-cd' });
    const m = modal(r ? 'Editar alerta' : 'Nueva alerta', h('form', { class: 'col', id: 'rf', onsubmit: async (e) => {
      e.preventDefault();
      try { const body = { label: label.value, terms: terms.value, fuzzy: fuzzy.checked, vibrate: vib.checked, cooldown: Number(cd.value) }; if (r) await api.patch(`/api/alert-rules/${r.id}`, body); else await api.post('/api/alert-rules', body); m.close(); await refreshRules(); toast('Alerta guardada', 'ok'); } catch (x) { fail(x); }
    } },
      h('div', { class: 'field' }, h('label', { for: 'r-label' }, 'Nombre de la alerta'), label),
      h('div', { class: 'field' }, h('label', { for: 'r-terms' }, 'Nombres, variantes, palabras o frases'), terms, h('span', { class: 'hint' }, 'Añade apodos y formas en que podrían decir tu nombre. Hasta 10.')),
      h('label', { class: 'check' }, fuzzy, h('span', {}, h('b', {}, 'Tolerar errores de transcripción'), h('br'), h('span', { class: 'hint' }, 'Detecta «Banesa» si buscas «Vanesa». Útil con nombres propios.'))),
      h('label', { class: 'check' }, vib, h('span', {}, h('b', {}, 'Vibrar en el celular'), h('br'), h('span', { class: 'hint' }, 'Solo funciona con la pantalla encendida y si el navegador lo permite.'))),
      h('div', { class: 'field' }, h('label', { for: 'r-cd' }, 'Segundos de espera entre avisos'), cd, h('span', { class: 'hint' }, 'Evita que se repita el aviso si lo dicen varias veces seguidas.'))),
    { actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'), h('button', { class: 'btn', type: 'submit', form: 'rf' }, 'Guardar')] });
  }
}

// ---------------------------------------------------------------- Notas
async function notes() {
  page('Notas', loading());
  const { notes: list } = await api.get('/api/notes');
  const grouped = new Map(); list.forEach((n) => { if (!grouped.has(n.class_id)) grouped.set(n.class_id, { title: n.class_title, items: [] }); grouped.get(n.class_id).items.push(n); });
  page('Notas', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Notas y marcadores'), h('p', {}, 'Privados: ni el docente ni tus compañeros los ven.')),
    list.length ? h('button', { class: 'btn ghost', onclick: () => download('mis-notas-incluaula.txt', [...grouped.values()].map((g) => `== ${g.title} ==\n` + g.items.map((n) => `- ${n.kind === 'marcador' ? '[marcador] ' : ''}${n.text}${n.fragment ? `\n    «${n.fragment}»` : ''}`).join('\n')).join('\n\n')) }, icon('download'), 'Exportar mis notas') : null),
    list.length ? [...grouped].map(([id, g]) => h('section', { class: 'mb' }, h('h2', { class: 'mb' }, g.title), h('div', { class: 'list' }, g.items.map((n) => h('div', { class: 'item' },
      h('div', { class: 'meta' }, h('span', {}, n.kind === 'marcador' ? '🔖 Marcador' : '📝 Nota'), h('span', {}, ago(n.created_at))), n.text ? h('p', {}, n.text) : null, n.fragment ? h('p', { class: 'frag' }, n.fragment) : null,
      h('div', { class: 'row mt', style: { gap: '6px' } }, h('a', { class: 'btn ghost sm', href: `#/clase/${id}${n.seq ? `?seg=${n.seq}` : ''}` }, 'Abrir clase'), h('button', { class: 'btn ghost sm', onclick: async () => { await api.del(`/api/notes/${n.id}`); notes(); } }, icon('trash'), 'Borrar'))))))) : empty('pencil', 'Todavía no tienes notas', 'Durante o después de una clase puedes escribir notas y marcar fragmentos.'));
}

// ---------------------------------------------------------------- Accesibilidad (RF-16)
function accessibility() {
  const p = prefs();
  const row = (label, hint, ctl) => h('div', { class: 'row between wrap', style: { padding: '14px 0', borderBottom: '1px solid var(--line)' } }, h('div', { style: { flex: '1 1 220px' } }, h('div', { class: 'strong' }, label), hint ? h('div', { class: 'small muted' }, hint) : null), ctl);
  const sw = (key) => h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: !!p[key], 'aria-label': key, onchange: (e) => { savePrefs({ [key]: e.target.checked }); } }), h('span'));
  const seg = (key, opts) => h('div', { class: 'seg-ctl', role: 'group' }, opts.map(([v, l]) => h('button', { type: 'button', 'aria-pressed': p[key] === v ? 'true' : 'false', onclick: (e) => { savePrefs({ [key]: v }); [...e.currentTarget.parentNode.children].forEach((b) => b.setAttribute('aria-pressed', 'false')); e.currentTarget.setAttribute('aria-pressed', 'true'); } }, l)));
  const size = h('input', { type: 'range', min: 16, max: 36, step: 1, value: p.fontSize, 'aria-label': 'Tamaño del texto de la transcripción', style: { width: '200px' }, oninput: (e) => { savePrefs({ fontSize: Number(e.target.value) }); lbl.textContent = `${e.target.value} px`; } });
  const lbl = h('span', { class: 'kbd' }, `${p.fontSize} px`);
  page('Accesibilidad', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Accesibilidad'), h('p', {}, 'Ajusta IncluAula a tu manera. No necesitas explicar por qué: cualquier persona puede usar estas opciones.')), h('button', { class: 'btn ghost', onclick: () => { savePrefs(DEFAULT_PREFS); accessibility(); toast('Preferencias restablecidas'); } }, icon('refresh'), 'Restablecer')),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, icon('text'), 'Lectura')),
        row('Tamaño del texto', 'Afecta la transcripción y los resúmenes.', h('div', { class: 'row' }, size, lbl)),
        row('Fuente de lectura fácil', 'Letras más distinguibles (Atkinson Hyperlegible).', sw('dyslexia')),
        row('Densidad de líneas', 'Más aire entre elementos.', seg('density', [['compacta', 'Compacta'], ['normal', 'Normal'], ['amplia', 'Amplia']])),
        row('Seguir la transcripción', 'Desplazarse automáticamente al texto más reciente.', sw('autoscroll'))),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, icon('sun'), 'Apariencia y movimiento')),
        row('Tema', 'Claro, oscuro o el de tu dispositivo.', seg('theme', [['claro', 'Claro'], ['oscuro', 'Oscuro'], ['sistema', 'Auto']])),
        row('Alto contraste', 'Bordes y colores más marcados.', seg('contrast', [['normal', 'Normal'], ['alto', 'Alto']])),
        row('Reducir movimiento', 'Quita animaciones.', sw('reduceMotion')),
        row('Permitir vibración en alertas', 'Si tu dispositivo lo admite.', sw('vibrate')))),
    h('div', { class: 'card mt' }, h('div', { class: 'card-h' }, h('h3', {}, 'Vista previa')), h('div', { class: 'preview', style: { fontSize: 'var(--read-size)', lineHeight: 1.6 } }, '«Camila, recuerda que el ', h('mark', {}, 'examen'), ' incluye un diagrama de casos de uso.»')));
}

// ---------------------------------------------------------------- Configuración
function settings() {
  const u = S.user; const guest = u.role === 'invitado';
  const name = h('input', { class: 'input', id: 'c-name', value: u.name }), alias = h('input', { class: 'input', id: 'c-alias', value: u.alias || '', placeholder: 'Opcional: cómo quieres que te muestre' });
  const cur = h('input', { class: 'input', type: 'password', id: 'p-cur', autocomplete: 'current-password' }), nw = h('input', { class: 'input', type: 'password', id: 'p-new', autocomplete: 'new-password' });
  page('Configuración', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Configuración'), h('p', {}, 'Tu perfil, tu contraseña y tu privacidad.'))),
    h('div', { class: 'grid g2' },
      h('form', { class: 'card col', onsubmit: async (e) => { e.preventDefault(); try { const r = await api.patch('/api/me', { name: name.value, alias: alias.value }); S.user = r.user; toast('Perfil actualizado', 'ok'); settings(); } catch (x) { fail(x); } } },
        h('div', { class: 'card-h' }, h('h3', {}, icon('user'), 'Perfil')),
        h('div', { class: 'field' }, h('label', { for: 'c-name' }, 'Nombre'), name), h('div', { class: 'field' }, h('label', { for: 'c-alias' }, 'Alias'), alias, h('span', { class: 'hint' }, 'Es el nombre que verá el docente en preguntas y turnos.')),
        u.email ? h('div', { class: 'field' }, h('label', {}, 'Correo'), h('div', { class: 'input', style: { display: 'flex', alignItems: 'center', opacity: .7 } }, u.email)) : null,
        h('button', { class: 'btn', style: { alignSelf: 'flex-start' } }, 'Guardar cambios')),
      guest ? h('div', { class: 'card' }, h('h3', {}, 'Cuenta de invitado'), h('p', { class: 'muted mt' }, 'Tu acceso es temporal. Si quieres conservar notas y alertas entre clases, pide una cuenta a tu institución.'))
        : h('form', { class: 'card col', onsubmit: async (e) => { e.preventDefault(); try { await api.post('/api/me/password', { current: cur.value, next: nw.value }); cur.value = nw.value = ''; toast('Contraseña cambiada', 'ok'); } catch (x) { fail(x); } } },
          h('div', { class: 'card-h' }, h('h3', {}, icon('lock'), 'Contraseña')), h('div', { class: 'field' }, h('label', { for: 'p-cur' }, 'Contraseña actual'), cur), h('div', { class: 'field' }, h('label', { for: 'p-new' }, 'Nueva contraseña'), nw, h('span', { class: 'hint' }, 'Mínimo 8 caracteres, con letras y números.')), h('button', { class: 'btn', style: { alignSelf: 'flex-start' } }, 'Cambiar contraseña'))),
    h('div', { class: 'card mt col' }, h('div', { class: 'card-h' }, h('h3', {}, icon('shield'), 'Privacidad')),
      h('p', { class: 'small muted' }, 'IncluAula no graba audio. Solo se guarda texto, y el docente decide qué publica. Puedes borrar tus datos personales cuando quieras.'),
      !['admin', 'docente'].includes(u.role) ? h('button', { class: 'btn ghost', style: { alignSelf: 'flex-start' }, onclick: async () => { if (await confirmBox('¿Borrar mis notas y avisos?', 'Se eliminarán todas tus notas, marcadores e historial de alertas. No se puede deshacer.', 'Borrar todo', true)) { const r = await api.del('/api/me/data'); toast(`Se borraron ${r.notes} notas y ${r.alerts} avisos`, 'ok'); refreshAlerts(); } } }, icon('trash'), 'Borrar mis notas y avisos') : null,
      h('button', { class: 'btn ghost', style: { alignSelf: 'flex-start' }, onclick: logout }, icon('out'), 'Cerrar sesión')));
}

export function initPageRoutes() {
  const A = { auth: true };
  route('/inicio', home, A); route('/clases', classes, A); route('/historial', history, A);
  route('/alertas', alerts, { auth: true, roles: ['estudiante', 'invitado'] }); route('/notas', notes, { auth: true, roles: ['estudiante'] });
  route('/accesibilidad', () => accessibility(), A); route('/config', () => settings(), A);
}
