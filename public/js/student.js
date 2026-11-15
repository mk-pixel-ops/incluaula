// Clase en vivo · vista del estudiante (y sala de espera).
import { S, h, icon, api, go, toast, fail, statusPill, fmtT, fmtClock, ago, highlight, connectStream, prefs, vibrate, store, clear, $, modal, confirmBox, delay, askText } from './core.js';
import { page, loading, empty, refreshAlerts } from './shell.js';
import { createTranscript } from './transcript.js';
import { createMarks, loadTerms } from './plus.js';

const PULSE = [
  ['perdi', 'lost', 'lost', 'Me perdí', 'Necesito retomar'], ['despacio', 'slow', 'slow', 'Más despacio', 'Va muy rápido'],
  ['repite', 'repeat', 'rep', 'Repite', 'Una vez más'], ['entendi', 'smile', 'ok', 'Entendido', 'Todo claro'],
];
const CLAR = [['repite', 'Repetir la última idea'], ['despacio', 'Hablar más despacio'], ['ejemplo', 'Dar un ejemplo'], ['termino', 'Explicar un término'], ['otra', 'Otra duda']];
const Q_STEPS = ['recibido', 'atendido', 'respondido', 'cerrado'];

export function waitingRoom(info) {
  const c = info.class;
  const stream = connectStream(c.id, { participant_status: (d) => { if (d.status === 'admitted') { toast('¡El docente te admitió!', 'ok'); go(`#/clase/${c.id}?r=${Date.now()}`); } else { toast('El docente no admitió tu ingreso.', 'err'); go('#/inicio'); } } });
  page(c.course, h('div', { class: 'wait-room' }, h('span', { class: 'spinner', style: { width: '44px', height: '44px' } }), h('h1', {}, 'Esperando que el docente te admita'),
    h('p', { class: 'muted' }, `Entraste a «${c.title}». Todavía no estás dentro de la clase: En cuanto el docente te deje pasar, esta pantalla cambiará sola.`),
    h('a', { class: 'btn ghost', href: '#/inicio' }, 'Salir de la sala')));
  return { cleanup: () => stream.close() };
}

export async function studentLive(info) {
  const c = info.class; const id = c.id;
  page(c.course, loading());
  const [{ segments }, ins, mats] = await Promise.all([api.get(`/api/classes/${id}/segments`), api.get(`/api/classes/${id}/insights`), api.get(`/api/classes/${id}/materials`)]);
  const st = { status: c.status, tab: store.get('incluaula_tab', 'ideas'), pulse: null, ins, mats: mats.materials, qs: [], shared: [], feed: [], turns: [], acts: [], notes: [], captioner: info.captioner, pending: [], clar: null, draftSeg: null, lastPulse: 0 };
  let T = null;
  const marks = createMarks(id, (seg) => T && T.refresh(seg.id));
  T = createTranscript({ live: true, follow: prefs().autoscroll, marksOf: (seg) => marks.kinds(seg.id), actions: (seg) => [
    ...marks.buttons(seg),
    h('button', { class: 'btn ghost icon sm', title: 'Hacer una pregunta sobre este fragmento', 'aria-label': 'Preguntar sobre este fragmento', onclick: () => { st.draftSeg = seg; setTab('preguntar'); } }, icon('help')),
    h('button', { class: 'btn ghost icon sm', title: 'Guardar este fragmento como marcador', 'aria-label': 'Guardar marcador', onclick: async () => { try { await api.post(`/api/classes/${id}/notes`, { kind: 'marcador', segment_id: seg.id, text: '' }); toast('Marcador guardado en tus notas', 'ok'); loadNotes(); } catch (x) { fail(x); } } }, icon('star')),
  ] });
  T.setAll(segments);
  marks.load().then(() => T.redraw()); loadTerms(id).then((t) => T.setTerms(t));

  // ---------- encabezado
  const pill = h('span'); const conn = h('span', { class: 'conn' }, h('i'), 'Conectado');
  const drawPill = () => { clear(pill).append(statusPill(st.status)); };
  drawPill();
  const focusBtn = h('button', { class: 'btn ghost sm', 'aria-pressed': prefs().focus, onclick: (e) => { const f = !grid.classList.contains('focus'); grid.classList.toggle('focus', f); grid.parentNode.classList.toggle('focus-mode', f); e.currentTarget.setAttribute('aria-pressed', f); } }, icon('eye'), 'Modo concentración');
  const head = h('div', { class: 'class-h' }, h('div', {}, h('div', { class: 'tiny muted strong', style: { textTransform: 'uppercase', letterSpacing: '.05em' } }, `${c.course} · ${c.teacher}`), h('h1', {}, c.title)), h('div', { class: 'row wrap' }, pill, conn, focusBtn));

  // ---------- pulso de comprensión (plus)
  const pulseNote = h('p', { class: 'tiny muted' }, 'Tu señal es anónima: el docente solo ve cuántas personas la envían.');
  const pulseBtns = PULSE.map(([kind, ic, cls, label, sub]) => h('button', { class: `pulse-btn ${cls}`, 'data-kind': kind, onclick: (e) => sendPulse(kind, e.currentTarget) }, icon(ic), label, h('small', {}, sub)));
  const pulseBar = h('section', { 'aria-label': 'Pulso de comprensión' }, h('div', { class: 'pulse-bar' }, pulseBtns), pulseNote);
  const drawPulse = () => {
    const live = st.status === 'en_vivo'; pulseBtns.forEach((b) => { b.disabled = !live; });
    const p = st.pulse;
    pulseNote.textContent = !live ? 'El pulso se activa cuando la clase está en vivo.' : p && p.total ? `Ahora mismo: ${p.counts.perdi + p.counts.repite + p.counts.despacio} necesitan apoyo · ${p.counts.entendi} entendieron. Tu señal es anónima.` : 'Tu señal es anónima: el docente solo ve cuántas personas la envían.';
  };
  async function sendPulse(kind, btn) {
    try { await api.post(`/api/classes/${id}/pulse`, { kind }); btn.classList.add('sent'); toast(kind === 'entendi' ? '¡Gracias! Se avisó que vas bien.' : 'Enviado de forma anónima. El docente lo verá.', 'ok'); pulseBtns.forEach((b) => { b.disabled = true; }); setTimeout(() => { btn.classList.remove('sent'); drawPulse(); }, 8000); }
    catch (x) { fail(x); }
  }

  // ---------- panel lateral
  const panel = h('div', { class: 'tabpanel', role: 'tabpanel' });
  const TABS = [['ideas', 'Ideas', 'bulb'], ['preguntar', 'Preguntar', 'help'], ['participar', 'Participar', 'hand'], ['actividades', 'Actividades', 'list'], ['alertas', 'Alertas', 'bell'], ['notas', 'Notas', 'pencil'], ['material', 'Material', 'file']];
  const tabsEl = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Herramientas de la clase' });
  const badges = {};
  function drawTabs() {
    clear(tabsEl);
    const list = st.captioner ? [['transcribir', 'Transcribir', 'keyboard'], ...TABS] : TABS;
    list.forEach(([k, l, ic]) => { const b = h('button', { class: 'tab', role: 'tab', 'aria-selected': st.tab === k, onclick: () => setTab(k) }, icon(ic), l, badges[k] ? h('span', { class: 'badge' }, badges[k]) : null); tabsEl.append(b); });
  }
  function setTab(k) { st.tab = k; store.set('incluaula_tab', k); badges[k] = 0; drawTabs(); drawPanel(); }
  const openActs = () => st.acts.filter((a) => a.status === 'abierta' && a.mine == null).length;

  function drawPanel() {
    clear(panel);
    const fn = { ideas: tabIdeas, preguntar: tabAsk, participar: tabParticipate, actividades: tabActs, alertas: tabAlerts, notas: tabNotes, material: tabMaterial, transcribir: tabCaption }[st.tab] || tabIdeas;
    panel.append(...[].concat(fn()).flat(Infinity).filter((x) => x != null && x !== false));
  }
  const redrawIf = (...tabs) => { if (tabs.includes(st.tab)) drawPanel(); };

  function tabIdeas() {
    const { keywords, ideas } = st.ins;
    return [
      h('div', { class: 'card pad-sm' }, h('h4', { class: 'mb' }, 'Palabras clave'), keywords.length ? h('div', { class: 'row wrap', style: { gap: '6px' } }, keywords.map((k) => h('button', { class: 'chip', style: { cursor: 'pointer', border: 0 }, title: `Aparece ${k.count} veces. Toca para buscarla.`, onclick: () => T.setQuery(k.term) }, '# ' + k.term))) : h('p', { class: 'small muted' }, 'Aparecerán cuando haya suficiente texto.')),
      h('div', { class: 'card pad-sm mt' }, h('div', { class: 'row between' }, h('h4', {}, 'Ideas principales'), h('span', { class: 'chip line' }, 'Automático')),
        h('p', { class: 'tiny muted mb' }, 'Generadas por IncluAula desde la transcripción. Toca una para ir al fragmento original.'),
        ideas.length ? h('div', { class: 'list' }, ideas.map((i) => h('button', { class: 'item', style: { textAlign: 'left', cursor: 'pointer' }, onclick: () => T.scrollToSeq(i.seq) }, h('p', { class: 'small' }, i.text)))) : h('p', { class: 'small muted' }, 'Todavía no hay ideas suficientes.')),
      st.shared.length || st.feed.length ? h('div', { class: 'card pad-sm mt' }, h('h4', { class: 'mb' }, 'Para todo el grupo'),
        h('div', { class: 'list' }, st.shared.map((s) => h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, 'Respuesta del docente')), h('p', { class: 'small strong' }, s.text), h('p', { class: 'small' }, s.answer))),
          st.feed.map((f) => h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, `Aporte de ${f.author}`)), h('p', { class: 'small' }, f.text))))) : null,
    ];
  }

  // Preguntas privadas (RF-22, RF-32) con borrador conservado
  const draftKey = `incluaula_draft_${id}`;
  function tabAsk() {
    const max = 500; const ta = h('textarea', { class: 'input', id: 'qtext', maxlength: max, placeholder: 'Escribe tu pregunta. Solo la verá el docente.', 'aria-describedby': 'qcount', value: store.get(draftKey, '') });
    const cnt = h('span', { id: 'qcount', class: 'tiny muted' }, `${ta.value.length}/${max}`);
    ta.addEventListener('input', () => { cnt.textContent = `${ta.value.length}/${max}`; store.set(draftKey, ta.value); });
    const send = h('button', { class: 'btn', onclick: () => submitQ(ta) }, icon('send'), 'Enviar al docente');
    const clar = (k, label) => h('button', { class: 'btn ghost sm', onclick: () => sendClar(k) }, label);
    return [
      h('div', { class: 'card pad-sm col' }, h('h4', {}, 'Pregunta privada'),
        st.draftSeg ? h('div', { class: 'item frag row between' }, h('span', { class: 'small' }, `Sobre: «${st.draftSeg.text.slice(0, 90)}${st.draftSeg.text.length > 90 ? '…' : ''}»`), h('button', { class: 'btn ghost icon sm', 'aria-label': 'Quitar fragmento', onclick: () => { st.draftSeg = null; drawPanel(); } }, icon('x'))) : null,
        ta, h('div', { class: 'row between' }, cnt, send)),
      h('div', { class: 'card pad-sm mt col' }, h('h4', {}, 'Pedir una aclaración rápida'), h('p', { class: 'tiny muted' }, 'El docente ve cuántas personas lo piden, nunca quién.'), h('div', { class: 'row wrap', style: { gap: '6px' } }, CLAR.map(([k, l]) => clar(k, l)))),
      h('h4', { class: 'mt mb' }, 'Mis preguntas'),
      h('div', { class: 'list' }, [...st.pending.map((p) => h('div', { class: 'item hot' }, h('p', { class: 'small' }, p.text), h('div', { class: 'row between mt' }, h('span', { class: 'chip amber' }, 'Envío pendiente'), h('button', { class: 'btn sm', onclick: () => { st.pending = st.pending.filter((x) => x !== p); store.set(draftKey, p.text); drawPanel(); } }, 'Recuperar borrador')))),
        ...st.qs.map((q) => h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, ago(q.created_at)), q.shared ? h('span', { class: 'chip' }, 'Compartida sin tu nombre') : null),
          h('p', { class: 'small strong' }, q.text), q.fragment ? h('p', { class: 'frag' }, q.fragment.text) : null,
          h('div', { class: 'steps' }, Q_STEPS.map((s, i) => h('span', { class: `step ${i <= Q_STEPS.indexOf(q.status) ? 'on' : ''}` }, s[0].toUpperCase() + s.slice(1)))),
          q.answer ? h('div', { class: 'notice info mt' }, icon('chat'), h('div', {}, h('b', {}, 'Docente: '), q.answer)) : null))]),
      !st.qs.length && !st.pending.length ? h('p', { class: 'small muted' }, 'Aún no has enviado preguntas.') : null,
    ];
  }
  async function submitQ(ta) {
    const text = ta.value.trim(); if (text.length < 3) return toast('Escribe tu pregunta (mínimo 3 letras).', 'err');
    try { await api.post(`/api/classes/${id}/questions`, { text, segment_id: st.draftSeg?.id }); store.set(draftKey, ''); st.draftSeg = null; toast('Pregunta enviada en privado', 'ok'); await loadQs(); }
    catch (x) { if (x.status === 0) { st.pending.push({ text }); store.set(draftKey, ''); toast('Sin conexión: tu pregunta quedó como borrador pendiente.', 'err'); drawPanel(); } else fail(x); }
  }
  async function sendClar(kind) {
    let text; if (kind === 'termino' || kind === 'otra') { text = await askText(kind === 'termino' ? 'Explicar un término' : 'Otra duda', kind === 'termino' ? '¿Qué término quieres que expliquen?' : 'Escribe tu duda (máx. 160 caracteres)'); if (!text) return; }
    try { await api.post(`/api/classes/${id}/clarifications`, { kind, text }); toast('Aclaración enviada. Se suma de forma anónima.', 'ok'); } catch (x) { fail(x); }
  }
  async function loadQs() { const r = await api.get(`/api/classes/${id}/questions`); st.qs = r.questions; st.shared = r.shared || []; redrawIf('preguntar', 'ideas'); }

  // Participar: turnos y aportes escritos (RF-24)
  function tabParticipate() {
    const mine = st.turns; const active = mine.find((t) => t.kind === 'palabra' && ['solicitado', 'asignado'].includes(t.status));
    const ta = h('textarea', { class: 'input', maxlength: 400, placeholder: 'Escribe lo que quieres aportar a la clase…' });
    const anon = h('input', { type: 'checkbox' });
    return [
      h('div', { class: 'card pad-sm col' }, h('h4', {}, 'Pedir la palabra'), h('p', { class: 'tiny muted' }, 'El docente verá tu solicitud y te dará el turno. Ningún micrófono se activa solo.'),
        active ? h('div', { class: `notice ${active.status === 'asignado' ? 'info' : ''}` }, icon(active.status === 'asignado' ? 'check' : 'clock'), h('div', {}, active.status === 'asignado' ? '¡Es tu turno! Puedes hablar.' : 'Solicitud enviada. Esperando al docente…'), h('button', { class: 'btn ghost sm', style: { marginLeft: 'auto' }, onclick: () => turnAct(active.id, 'cancel') }, 'Cancelar'))
          : h('button', { class: 'btn soft', onclick: async () => { try { await api.post(`/api/classes/${id}/turns`, { kind: 'palabra' }); await loadTurns(); } catch (x) { fail(x); } } }, icon('hand'), 'Pedir la palabra')),
      h('div', { class: 'card pad-sm mt col' }, h('h4', {}, 'Aporte escrito'), h('p', { class: 'tiny muted' }, 'El docente puede leerlo en voz alta o publicarlo para el grupo.'), ta,
        h('label', { class: 'check' }, anon, h('span', { class: 'small' }, 'Publicar sin mostrar mi nombre')),
        h('button', { class: 'btn', onclick: async () => { try { await api.post(`/api/classes/${id}/turns`, { kind: 'escrito', text: ta.value, anonymous: anon.checked }); ta.value = ''; toast('Aporte enviado al docente', 'ok'); await loadTurns(); } catch (x) { fail(x); } } }, icon('send'), 'Enviar aporte')),
      h('h4', { class: 'mt mb' }, 'Mis solicitudes'),
      h('div', { class: 'list' }, mine.length ? mine.map((t) => h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, t.kind === 'palabra' ? 'Turno de palabra' : 'Aporte escrito'), h('span', { class: 'chip line' }, t.status)), t.text ? h('p', { class: 'small' }, t.text) : null)) : [h('p', { class: 'small muted' }, 'Nada por ahora.')]),
    ];
  }
  const turnAct = async (tid, action) => { try { await api.patch(`/api/turns/${tid}`, { action }); await loadTurns(); } catch (x) { fail(x); } };
  async function loadTurns() { const r = await api.get(`/api/classes/${id}/turns`); st.turns = r.turns; st.feed = r.feed || []; redrawIf('participar', 'ideas'); }

  // Actividades breves (RF-27)
  function tabActs() {
    if (!st.acts.length) return empty('list', 'Sin actividades', 'Cuando el docente lance una pregunta o encuesta, aparecerá aquí.');
    return h('div', { class: 'list' }, st.acts.map((a) => {
      const closed = a.status === 'cerrada'; const opts = a.options || [];
      const ans = async (v) => { try { await api.post(`/api/activities/${a.id}/respond`, { answer: v }); a.mine = String(v); toast('Respuesta enviada', 'ok'); drawPanel(); } catch (x) { fail(x); } };
      let body;
      if (a.kind === 'abierta') { const t = h('textarea', { class: 'input', maxlength: 300, disabled: closed, value: a.mine || '' }); body = [t, closed ? null : h('button', { class: 'btn sm', onclick: () => ans(t.value) }, a.mine ? 'Actualizar respuesta' : 'Enviar respuesta')]; }
      else body = opts.map((o, i) => {
        const res = a.results; const tot = res?.total || 0; const n = res?.counts?.[i] || 0;
        const cls = closed && a.shared && a.correct === i ? 'good' : closed && a.shared && a.mine === String(i) && a.correct != null && a.correct !== i ? 'bad' : a.mine === String(i) ? 'sel' : '';
        return h('button', { class: `opt ${cls}`, disabled: closed, onclick: () => ans(i), 'aria-pressed': a.mine === String(i) }, h('span', { class: 'grow' }, o), res && a.shared ? h('span', { class: 'tiny muted' }, `${tot ? Math.round((100 * n) / tot) : 0}%`) : null);
      });
      return h('div', { class: `item ${closed ? '' : 'hot'}` }, h('div', { class: 'meta' }, h('span', {}, closed ? 'Cerrada' : a.closes_at ? `Cierra ${fmtClock(a.closes_at)}` : 'Abierta'), h('span', { class: 'chip line' }, a.kind === 'comprension' ? 'Comprobación' : a.kind)), h('p', { class: 'strong mb' }, a.prompt), h('div', { class: 'col', style: { gap: '8px' } }, body));
    }));
  }

  // Alertas de esta clase
  let myRules = [], myAlerts = [];
  async function loadAlertsTab() { const [r, a] = await Promise.all([api.get('/api/alert-rules'), api.get(`/api/alerts?class_id=${id}`)]); myRules = r.rules; myAlerts = a.alerts; redrawIf('alertas'); }
  function tabAlerts() {
    return [h('div', { class: 'card pad-sm' }, h('div', { class: 'row between mb' }, h('h4', {}, 'Mis reglas'), h('a', { class: 'btn ghost sm', href: '#/alertas' }, 'Administrar')),
      myRules.length ? h('div', { class: 'list' }, myRules.map((r) => h('div', { class: 'row between' }, h('div', {}, h('div', { class: 'small strong' }, r.label), h('div', { class: 'tiny muted' }, r.terms.join(' · '))), h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: r.active, 'aria-label': `Alerta ${r.label}`, onchange: async (e) => { await api.patch(`/api/alert-rules/${r.id}`, { active: e.target.checked }); } }), h('span'))))) : h('p', { class: 'small muted' }, 'Aún no tienes reglas. Crea una con tu nombre para que IncluAula te avise.'),
      h('a', { class: 'btn soft sm mt', href: '#/alertas' }, icon('plus'), 'Crear alerta')),
    h('h4', { class: 'mt mb' }, 'Avisos de esta clase'),
    h('div', { class: 'list' }, myAlerts.length ? myAlerts.map((a) => h('div', { class: 'item hot' }, h('div', { class: 'meta' }, h('span', {}, a.label), h('span', {}, ago(a.created_at))), a.context ? h('p', { class: 'small' }, a.context.slice(0, a.ms), h('mark', {}, a.context.slice(a.ms, a.me)), a.context.slice(a.me)) : null, h('button', { class: 'btn ghost sm mt', onclick: () => T.scrollToSeq(a.seq) }, 'Ver en la transcripción'))) : [h('p', { class: 'small muted' }, 'Nada por ahora.')])];
  }

  // Notas
  async function loadNotes() { const r = await api.get(`/api/classes/${id}/notes`); st.notes = r.notes; redrawIf('notas'); }
  function tabNotes() {
    const ta = h('textarea', { class: 'input', placeholder: 'Escribe una nota privada…', maxlength: 600 });
    return [h('div', { class: 'card pad-sm col' }, ta, h('button', { class: 'btn', onclick: async () => { try { await api.post(`/api/classes/${id}/notes`, { text: ta.value }); ta.value = ''; await loadNotes(); } catch (x) { fail(x); } } }, icon('plus'), 'Guardar nota')),
      h('div', { class: 'list mt' }, st.notes.length ? st.notes.map((n) => h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, n.kind === 'marcador' ? '🔖 Marcador' : '📝 Nota'), h('button', { class: 'btn ghost icon sm', 'aria-label': 'Borrar', onclick: async () => { await api.del(`/api/notes/${n.id}`); loadNotes(); } }, icon('trash'))), n.text ? h('p', { class: 'small' }, n.text) : null, n.fragment ? h('button', { class: 'frag', style: { all: 'unset', cursor: 'pointer', display: 'block', color: 'var(--muted)', borderLeft: '3px solid var(--accent)', paddingLeft: '10px', fontSize: '.85rem' }, onclick: () => T.scrollToSeq(n.seq) }, n.fragment) : null)) : [h('p', { class: 'small muted' }, 'Tus notas son privadas.')])];
  }

  function tabMaterial() {
    return st.mats.length ? h('div', { class: 'list' }, st.mats.map((m) => h('a', { class: 'item row', href: m.kind === 'enlace' ? m.url : `/api/materials/${m.id}/download`, target: '_blank', rel: 'noopener noreferrer', style: { textDecoration: 'none', color: 'inherit' } }, icon(m.kind === 'enlace' ? 'link' : 'file'), h('div', { class: 'grow' }, h('div', { class: 'strong small' }, m.title), h('div', { class: 'tiny muted' }, m.kind === 'enlace' ? new URL(m.url).hostname : `${m.filename} · ${(m.size / 1024).toFixed(0)} KB`)), icon('arrow-r')))) : empty('file', 'Sin material', 'El docente puede compartir enlaces y archivos aquí.');
  }

  // Apoyo de transcripción entre compañeros
  function tabCaption() {
    const ta = h('textarea', { class: 'input', placeholder: 'Escribe lo que dice el docente y presiona Enter para enviarlo…', style: { minHeight: '110px' } });
    let t; ta.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => api.post(`/api/classes/${id}/partial`, { text: ta.value }).catch(() => {}), 350); });
    const send = async () => { const text = ta.value.trim(); if (!text) return; try { await api.post(`/api/classes/${id}/segments`, { text }); ta.value = ''; } catch (x) { fail(x); } };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    return [h('div', { class: 'notice info mb' }, icon('headset'), h('div', {}, h('b', {}, 'Eres apoyo de transcripción. '), 'Lo que escribas aparece para toda la clase como subtítulo. Gracias por ayudar a tus compañeros.')), ta, h('button', { class: 'btn mt', onclick: send }, icon('send'), 'Enviar subtítulo')];
  }

  // ---------- alertas en pantalla
  const stack = h('div', { class: 'alert-stack', 'aria-live': 'assertive' });
  function showAlert(a) {
    if (prefs().vibrate && a.vibrate) vibrate();
    const card = h('div', { class: 'alert-card', role: 'alert' },
      h('div', { class: 'tt' }, icon('bell'), `Posible mención · ${a.label}`),
      h('q', {}, a.context.slice(0, a.ms), h('mark', {}, a.context.slice(a.ms, a.me)), a.context.slice(a.me)),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        h('button', { class: 'btn sm', onclick: () => { T.scrollToSeq(a.seq); card.remove(); } }, 'Ver contexto'),
        h('button', { class: 'btn ghost sm', onclick: async () => { try { await api.patch(`/api/alerts/${a.id}`, { bookmarked: true }); toast('Guardado en tus marcadores', 'ok'); card.remove(); } catch (x) { fail(x); } } }, icon('star'), 'Guardar'),
        h('button', { class: 'btn ghost sm', onclick: () => { api.patch(`/api/alerts/${a.id}`, { read: true }).then(refreshAlerts); card.remove(); } }, 'Cerrar')));
    stack.prepend(card); setTimeout(() => card.remove(), 30000); myAlerts.unshift({ ...a, created_at: a.created_at }); redrawIf('alertas');
  }

  // ---------- tiempo real
  const stream = connectStream(id, {
    segment: (s) => { T.add(s); st.ins.segments = (st.ins.segments || 0) + 1; },
    partial: (d) => T.setPartial(d.text),
    segment_edit: (d) => T.update(d.id, d.text),
    state: (d) => { if (d.status === 'eliminada') { toast('El docente eliminó esta clase.'); return go('#/inicio'); } if (d.status === 'suspendida' || d.status === 'archivada') { toast(d.status === 'suspendida' ? 'El administrador suspendió esta clase.' : 'La clase fue archivada.', 'err'); return go('#/inicio'); } st.status = d.status; drawPill(); drawPulse(); T.setPartial(''); if (d.status === 'finalizada') { toast('La clase terminó. El docente decidirá qué contenido publica.'); setTimeout(() => go(`#/clase/${id}?r=${Date.now()}`), 1500); } if (d.status === 'pausada') toast('El docente pausó la transcripción.'); if (d.status === 'en_vivo') toast('La transcripción está en vivo.', 'ok'); },
    insights: (d) => { st.ins = d; redrawIf('ideas'); },
    pulse: (d) => { st.pulse = d; drawPulse(); },
    question: (q) => { const i = st.qs.findIndex((x) => x.id === q.id); if (i >= 0) { const was = st.qs[i].status; st.qs[i] = q; if (q.answer && was !== 'respondido') toast('El docente respondió tu pregunta', 'ok'); } else st.qs.unshift(q); redrawIf('preguntar'); },
    shared_answer: (d) => { st.shared.unshift(d); badges.ideas = (badges.ideas || 0) + 1; drawTabs(); redrawIf('ideas'); },
    contribution: (d) => { st.feed.unshift(d); redrawIf('ideas'); },
    turn: (t) => { const i = st.turns.findIndex((x) => x.id === t.id); if (i >= 0) st.turns[i] = t; else st.turns.unshift(t); if (t.status === 'asignado') toast('¡Es tu turno para hablar!', 'ok', 8000); redrawIf('participar'); },
    activity: (a) => { const i = st.acts.findIndex((x) => x.id === a.id); if (i >= 0) st.acts[i] = { ...a, mine: a.mine ?? st.acts[i].mine }; else { st.acts.unshift(a); toast('El docente lanzó una actividad', 'ok'); } badges.actividades = st.tab === 'actividades' ? 0 : openActs(); drawTabs(); redrawIf('actividades'); },
    material: (m) => { st.mats.unshift(m); toast(`Nuevo material: ${m.title}`); redrawIf('material'); },
    alert: showAlert,
    participant_status: (d) => { if (d.status !== 'admitted') { toast('Ya no estás en esta clase.', 'err'); go('#/inicio'); } else if (d.captioner !== undefined && d.captioner !== st.captioner) { st.captioner = d.captioner; toast(d.captioner ? 'El docente te nombró apoyo de transcripción' : 'Ya no eres apoyo de transcripción', 'ok'); drawTabs(); drawPanel(); } },
  }, async (ok, reopened) => {
    conn.className = `conn${ok ? '' : ' off'}`; clear(conn).append(h('i'), ok ? 'Conectado' : 'Reconectando…');
    if (ok && reopened) { try { const r = await api.get(`/api/classes/${id}/segments?after=${T.lastSeq}`); r.segments.forEach(T.add); } catch { /* */ } } // RF-11: sincroniza sin duplicar
  });

  const grid = h('div', { class: 'live-grid' }, h('div', { class: 'main-col' }, pulseBar, T.el), h('aside', { class: 'side-col', 'aria-label': 'Herramientas' }, tabsEl, panel));
  page(c.course, h('div', {}, head, grid, stack));
  drawTabs(); drawPanel(); drawPulse();
  const seg = new URLSearchParams(location.hash.split('?')[1] || '').get('seg'); if (seg) setTimeout(() => T.scrollToSeq(seg), 300);

  // carga inicial de datos personales
  api.get(`/api/classes/${id}/pulse`).then((r) => { st.pulse = r.live; drawPulse(); }).catch(() => {});
  loadQs(); loadTurns(); loadNotes(); loadAlertsTab();
  api.get(`/api/classes/${id}/activities`).then((r) => { st.acts = r.activities; badges.actividades = openActs(); drawTabs(); redrawIf('actividades'); }).catch(() => {});
  return { cleanup: () => stream.close() };
}
