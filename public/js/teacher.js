// Sala de control del docente: estado de la sesión, captura de voz, cola de participación y Pulso de Comprensión.
import { S, h, icon, api, go, toast, fail, statusPill, fmtT, fmtClock, ago, connectStream, store, clear, modal, confirmBox, copy, delay, askText, prefs } from './core.js';
import { page, loading, empty } from './shell.js';
import { createTranscript } from './transcript.js';
import { glossaryEditor, loadTerms } from './plus.js';
import { qrSvg } from './qr.js';
import { DEMO_SCRIPT } from './demo.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const clientId = (() => { let c = sessionStorage.getItem('incluaula_client'); if (!c) { c = Math.random().toString(36).slice(2, 12); sessionStorage.setItem('incluaula_client', c); } return c; })();

function joinUrl(origin, code) { return `${origin}/#/unirse/${code}`; }
export async function qrModal(cls) {
  let origins = [location.origin];
  try { const r = await api.get('/api/network'); if (/localhost|127\.0\.0\.1/.test(location.hostname)) origins = [...r.urls, location.origin]; else origins = [location.origin, ...r.urls.filter((u) => u !== location.origin)]; } catch { /* */ }
  const sel = h('select', { class: 'input', 'aria-label': 'Dirección para los estudiantes' }, origins.map((o) => h('option', { value: o }, o)));
  const box = h('div', { class: 'qr-box' }); const link = h('code', { class: 'kbd', style: { wordBreak: 'break-all' } });
  const draw = () => { const u = joinUrl(sel.value, cls.code); box.innerHTML = qrSvg(u); link.textContent = u; }; // SVG generado localmente
  sel.onchange = draw; draw();
  modal('Código QR de la clase', h('div', { class: 'col', style: { alignItems: 'center', textAlign: 'center' } }, box, h('div', { class: 'room-code' }, cls.code),
    h('p', { class: 'small muted' }, 'Los estudiantes escanean el QR o escriben el código en ', h('b', {}, 'incluaula'), '.'),
    origins.length > 1 ? h('div', { class: 'field', style: { width: '100%', textAlign: 'left' } }, h('label', {}, '¿Con qué dirección entran?'), sel, h('span', { class: 'hint' }, 'Si das la clase sin internet, elige la dirección de red local (empieza por 192.168… o 10.…).')) : null, link,
    h('button', { class: 'btn soft', onclick: () => copy(link.textContent, 'Enlace copiado') }, icon('copy'), 'Copiar enlace')), { wide: false });
}

export async function teacherRoom(info) {
  const c = info.class; const id = c.id;
  page(c.course, loading());
  const [{ segments }, ins, mats] = await Promise.all([api.get(`/api/classes/${id}/segments`), api.get(`/api/classes/${id}/insights`), api.get(`/api/classes/${id}/materials`)]);
  const st = { status: c.status, tab: store.get('incluaula_ttab', 'preguntas'), qs: [], turns: [], clar: { groups: [], texts: [] }, acts: [], pulse: { live: null, report: null }, people: [], mats: mats.materials, ins, tts: c.tts_device === clientId, online: 0, source: store.get('incluaula_src', SR ? 'mic' : 'manual'), mic: 'off', moments: [], speaking: null };
  const badges = {};
  let curTerms = [];
  const glBtn = h('button', { class: 'btn ghost sm', title: 'Términos técnicos del curso', onclick: () => glossaryEditor(id, curTerms, (t) => { curTerms = t; T.setTerms(t); }) }, icon('book'), 'Términos');
  const T = createTranscript({ live: true, tools: [glBtn], actions: (seg) => [h('button', { class: 'btn ghost icon sm', title: 'Corregir este fragmento', 'aria-label': 'Corregir fragmento', onclick: () => editSeg(seg) }, icon('pencil'))] });
  T.setAll(segments);
  loadTerms(id).then((t) => { curTerms = t; T.setTerms(t); });
  function editSeg(seg) {
    const ta = h('textarea', { class: 'input', maxlength: 600, value: seg.text, style: { minHeight: '110px' } });
    const m = modal('Corregir fragmento', h('div', { class: 'col' }, h('p', { class: 'small muted' }, 'IncluAula conserva el texto original y marca este fragmento como «editado» para que nadie lo vea cambiado en silencio.'), ta),
      { actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'), h('button', { class: 'btn', onclick: async () => { try { await api.patch(`/api/segments/${seg.id}`, { text: ta.value }); m.close(); toast('Fragmento corregido', 'ok'); } catch (x) { fail(x); } } }, 'Guardar')] });
  }

  // ---------- captura de voz
  const rec = { r: null, want: false, utterStart: 0, lastPartial: 0, stream: null, ctx: null, timer: null, level: 0, lastSound: 0 };
  const micNote = h('span', { class: 'small' }); const meterBar = h('i'); const meter = h('div', { class: 'meter' }, meterBar);
  const setMic = (s, msg) => { st.mic = s; clear(micNote).append(msg); };
  async function startLevel() {
    try {
      rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      rec.ctx = new (window.AudioContext || window.webkitAudioContext)(); const src = rec.ctx.createMediaStreamSource(rec.stream); const an = rec.ctx.createAnalyser(); an.fftSize = 512; src.connect(an);
      const buf = new Uint8Array(an.fftSize); rec.lastSound = Date.now();
      rec.timer = setInterval(() => { an.getByteTimeDomainData(buf); let s = 0; for (const v of buf) s += ((v - 128) / 128) ** 2; const lvl = Math.sqrt(s / buf.length); meterBar.style.width = `${Math.min(100, lvl * 400)}%`; if (lvl > 0.02) { rec.lastSound = Date.now(); if (st.mic === 'silence') setMic('on', 'Audio detectado'); } else if (Date.now() - rec.lastSound > 7000 && st.mic === 'on') setMic('silence', 'No se detecta audio. Revisa el micrófono o acércate más.'); }, 120);
      setMic('on', 'Micrófono activo · audio detectado'); return true;
    } catch (e) { setMic('denied', e.name === 'NotAllowedError' ? 'Permiso de micrófono denegado. Actívalo en el candado de la barra de direcciones.' : 'No se pudo abrir el micrófono.'); return false; }
  }
  function stopLevel() { clearInterval(rec.timer); rec.stream && rec.stream.getTracks().forEach((t) => t.stop()); rec.ctx && rec.ctx.close().catch(() => {}); rec.stream = rec.ctx = null; meterBar.style.width = '0'; }
  function startRecognition() {
    if (!SR) return setMic('unsupported', 'Este navegador no reconoce voz. Usa Chrome o Edge, o escribe/usa el modo demostración.');
    rec.want = true;
    const r = new SR(); rec.r = r; r.lang = 'es-PE'; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]; const txt = res[0].transcript.trim(); if (!txt) continue;
        const now = Date.now(); const since = rec.lastAt ? now - rec.lastAt : 0; rec.lastAt = now;
        if (res.isFinal) { rec.lastAt = 0; sendSegment(txt, Math.min(since, 59000), res[0].confidence); } else interim += ' ' + txt;
      }
      if (interim && Date.now() - rec.lastPartial > 450) { rec.lastPartial = Date.now(); api.post(`/api/classes/${id}/partial`, { text: interim.trim() }).catch(() => {}); }
    };
    r.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { rec.want = false; setMic('denied', 'El navegador bloqueó el reconocimiento de voz.'); } else if (e.error === 'network') setMic('network', 'El reconocimiento de voz de Chrome necesita internet. Usa el modo «Escribir» si no tienes conexión.'); };
    r.onend = () => { if (rec.want && st.status === 'en_vivo' && !st.speaking) setTimeout(() => { try { r.start(); } catch { /* ya activo */ } }, 250); };
    try { r.start(); } catch { /* */ }
  }
  function stopRecognition() { rec.want = false; try { rec.r && rec.r.stop(); } catch { /* */ } rec.r = null; }
  async function sendSegment(text, asr_ms, conf) { try { await api.post(`/api/classes/${id}/segments`, { text, asr_ms, conf }); } catch (x) { if (x.status !== 400) fail(x); } }

  // ---------- modo demostración
  let demoRun = false;
  async function runDemo() {
    demoRun = true; drawSource();
    for (const line of DEMO_SCRIPT) {
      if (!demoRun || st.status !== 'en_vivo') break;
      const words = line.split(' ');
      for (let i = 3; i < words.length && demoRun; i += 3) { api.post(`/api/classes/${id}/partial`, { text: words.slice(0, i).join(' ') }).catch(() => {}); await delay(380); }
      if (!demoRun || st.status !== 'en_vivo') break;
      await sendSegment(line, 700 + Math.round(Math.random() * 600));
      for (let k = 0; k < 14 && demoRun; k++) await delay(250);
    }
    demoRun = false; drawSource();
  }

  // ---------- estado de la sesión
  async function setState(status) {
    try {
      if (status === 'en_vivo' && st.source === 'mic' && !rec.stream) { if (!(await startLevel())) { if (!(await confirmBox('Sin micrófono', 'No se pudo activar el micrófono. ¿Quieres iniciar igual y usar el modo «Escribir» o la demostración?', 'Iniciar igual'))) return; st.source = 'manual'; } }
      if (status === 'finalizada' && !(await confirmBox('¿Finalizar la clase?', 'Se detendrá la transcripción. Nada se publica hasta que lo decidas tú.', 'Finalizar clase', true))) return;
      await api.post(`/api/classes/${id}/state`, { status });
      if (status === 'en_vivo' && st.source === 'mic') startRecognition();
      if (status === 'pausada' || status === 'finalizada') { stopRecognition(); stopLevel(); demoRun = false; setMic('off', 'Micrófono apagado'); }
      if (status === 'finalizada') { toast('Clase finalizada. Revisa el resumen y decide qué publicar.', 'ok'); go(`#/clase/${id}?r=${Date.now()}`); }
    } catch (x) { fail(x); }
  }
  const stateBtns = h('div', { class: 'row wrap' }); const pill = h('span'); const conn = h('span', { class: 'conn' }, h('i'), 'Conectado'); const presence = h('span', { class: 'chip line' }, icon('users'), '0 conectados');
  function drawState() {
    clear(pill).append(statusPill(st.status)); clear(stateBtns);
    const b = (label, ic, status, cls = '') => h('button', { class: `btn ${cls}`, onclick: () => setState(status) }, icon(ic), label);
    ({ borrador: () => stateBtns.append(b('Programar', 'clock', 'programada')), programada: () => stateBtns.append(b('Abrir sala', 'users', 'en_espera'), b('Iniciar ya', 'play', 'en_vivo', 'soft')),
      en_espera: () => stateBtns.append(b('Iniciar transcripción', 'mic', 'en_vivo'), b('Cerrar sala', 'stop', 'finalizada', 'ghost')),
      en_vivo: () => stateBtns.append(b('Pausar', 'pause', 'pausada', 'amber'), b('Finalizar clase', 'stop', 'finalizada', 'danger')),
      pausada: () => stateBtns.append(b('Reanudar', 'play', 'en_vivo'), b('Finalizar clase', 'stop', 'finalizada', 'danger')) })[st.status]?.();
    drawSource();
  }

  // ---------- fuente de texto
  const sourceBox = h('div', { class: 'card' });
  function drawSource() {
    clear(sourceBox);
    const live = st.status === 'en_vivo'; const open = ['en_espera', 'en_vivo', 'pausada'].includes(st.status);
    if (!open) return sourceBox.append(h('div', { class: 'row small muted' }, icon('mic-off'), 'El micrófono está apagado. Crear o programar una clase nunca lo enciende: tú decides cuándo empezar.'));
    const seg = h('div', { class: 'seg-ctl', role: 'group', 'aria-label': 'Fuente de texto' }, [['mic', 'mic', 'Micrófono'], ['manual', 'keyboard', 'Escribir'], ['demo', 'zap', 'Demostración']].map(([k, ic, l]) => h('button', { type: 'button', 'aria-pressed': st.source === k, onclick: () => { if (st.source === 'mic' && k !== 'mic') { stopRecognition(); stopLevel(); setMic('off', 'Micrófono apagado'); } st.source = k; store.set('incluaula_src', k); if (k === 'mic' && live) { startLevel().then((ok) => ok && startRecognition()); } drawSource(); } }, l)));
    const ttsSw = h('label', { class: 'check', title: 'Solo este equipo reproducirá los aportes en voz alta' }, h('input', { type: 'checkbox', checked: st.tts, onchange: async (e) => { st.tts = e.target.checked; try { await api.post(`/api/classes/${id}/tts-device`, { clientId: st.tts ? clientId : null }); toast(st.tts ? 'Este equipo leerá los aportes autorizados' : 'Lectura en voz alta desactivada', 'ok'); } catch (x) { fail(x); } } }), h('span', { class: 'small' }, 'Este equipo lee aportes en voz alta'));
    let body;
    if (st.source === 'mic') body = h('div', { class: 'col', style: { gap: '10px' } }, h('div', { class: 'mic-state' }, icon(st.mic === 'denied' || st.mic === 'off' ? 'mic-off' : 'mic'), h('div', { class: 'grow col', style: { gap: '6px' } }, micNote, meter)),
      !SR ? h('div', { class: 'notice' }, icon('alert'), 'Este navegador no incluye reconocimiento de voz. Abre IncluAula en Google Chrome o Microsoft Edge, o usa «Escribir».') : h('p', { class: 'tiny muted' }, 'El reconocimiento de voz lo hace el navegador (Chrome o Edge) con internet. IncluAula no guarda audio, solo el texto. Para mejor precisión usa micrófono de solapa.'));
    else if (st.source === 'manual') {
      const ta = h('textarea', { class: 'input', placeholder: live ? 'Escribe lo que se dice y presiona Enter para enviarlo…' : 'Inicia la transcripción para escribir…', disabled: !live, style: { minHeight: '74px' } });
      let t; ta.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => api.post(`/api/classes/${id}/partial`, { text: ta.value }).catch(() => {}), 350); });
      const send = () => { const v = ta.value.trim(); if (v) { sendSegment(v); ta.value = ''; } };
      ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
      body = h('div', { class: 'col', style: { gap: '8px' } }, ta, h('div', { class: 'row between' }, h('span', { class: 'tiny muted' }, 'Funciona sin internet. También puedes nombrar a un estudiante como apoyo de transcripción (pestaña Personas).'), h('button', { class: 'btn sm', disabled: !live, onclick: send }, icon('send'), 'Enviar')));
    } else body = h('div', { class: 'row between wrap' }, h('p', { class: 'small muted', style: { flex: '1 1 260px' } }, 'Simula una clase real con un guion (incluye los nombres «Camila», «Mateo» y «Valeria» para probar alertas). No necesita micrófono ni internet.'),
      demoRun ? h('button', { class: 'btn danger sm', onclick: () => { demoRun = false; drawSource(); } }, icon('stop'), 'Detener demostración') : h('button', { class: 'btn sm', disabled: !live, onclick: runDemo }, icon('play'), live ? 'Iniciar demostración' : 'Inicia la clase primero'));
    sourceBox.append(h('div', { class: 'row between wrap mb' }, seg, ttsSw), body);
  }

  // ---------- lectura en voz alta (TTS) con prevención de recaptura
  const speakBar = h('div', { class: 'notice info', hidden: true, role: 'status' });
  function speak(d) {
    if (d.device !== clientId || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(d.text); u.lang = 'es-PE'; u.rate = 0.95;
    const was = rec.want; stopRecognition(); st.speaking = d;
    clear(speakBar).append(icon('volume'), h('div', { class: 'grow' }, `Leyendo el aporte de ${d.author}…`), h('button', { class: 'btn sm', onclick: stopSpeak }, icon('stop'), 'Detener')); speakBar.hidden = false;
    const done = () => { st.speaking = null; speakBar.hidden = true; if (was && st.status === 'en_vivo') setTimeout(startRecognition, 400); };
    u.onend = done; u.onerror = done; speechSynthesis.cancel(); speechSynthesis.speak(u);
  }
  const stopSpeak = () => { try { speechSynthesis.cancel(); } catch { /* */ } api.post(`/api/classes/${id}/tts-stop`).catch(() => {}); };

  // ---------- panel lateral
  const panel = h('div', { class: 'tabpanel', role: 'tabpanel' }); const tabsEl = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Herramientas del docente' });
  const TABS = [['preguntas', 'Preguntas', 'help'], ['turnos', 'Turnos', 'hand'], ['aclaraciones', 'Aclaraciones', 'chat'], ['actividades', 'Actividades', 'list'], ['pulso', 'Pulso', 'target'], ['personas', 'Personas', 'users'], ['material', 'Material', 'file']];
  const pending = () => ({ preguntas: st.qs.filter((q) => q.status === 'recibido').length, turnos: st.turns.filter((t) => t.status === 'solicitado').length, aclaraciones: st.clar.groups.reduce((n, g) => n + g.count, 0), personas: st.people.filter((p) => p.status === 'waiting').length });
  function drawTabs() { const pn = pending(); clear(tabsEl); TABS.forEach(([k, l, ic]) => tabsEl.append(h('button', { class: 'tab', role: 'tab', 'aria-selected': st.tab === k, onclick: () => { st.tab = k; store.set('incluaula_ttab', k); drawTabs(); drawPanel(); } }, icon(ic), l, pn[k] ? h('span', { class: 'badge' }, pn[k]) : null))); }
  function drawPanel() { clear(panel); panel.append(...[].concat(({ preguntas: tabQs, turnos: tabTurns, aclaraciones: tabClar, actividades: tabActs, pulso: tabPulse, personas: tabPeople, material: tabMats })[st.tab]()).flat(Infinity).filter((x) => x != null && x !== false)); }
  const redraw = (...k) => { drawTabs(); if (k.includes(st.tab)) drawPanel(); };

  const Q_STEPS = ['recibido', 'atendido', 'respondido', 'cerrado'];
  function tabQs() {
    if (!st.qs.length) return empty('help', 'Sin preguntas todavía', 'Las preguntas privadas de tu grupo llegan aquí.');
    return h('div', { class: 'list' }, st.qs.map((q) => {
      const ans = h('textarea', { class: 'input', placeholder: 'Escribe tu respuesta…', maxlength: 800, style: { minHeight: '60px' } }, q.answer || ''); const share = h('input', { type: 'checkbox', checked: q.shared });
      return h('div', { class: `item ${q.status === 'recibido' ? 'hot' : ''}` }, h('div', { class: 'meta' }, h('span', {}, `${q.author} · ${ago(q.created_at)}`), h('span', { class: 'chip line' }, q.status)), h('p', { class: 'strong small' }, q.text), q.fragment ? h('p', { class: 'frag' }, q.fragment.text) : null,
        q.status !== 'cerrado' ? h('div', { class: 'col mt', style: { gap: '8px' } }, ans, h('label', { class: 'check' }, share, h('span', { class: 'tiny' }, 'Compartir con el grupo sin mostrar el nombre')),
          h('div', { class: 'row wrap', style: { gap: '6px' } }, h('button', { class: 'btn sm', onclick: async () => { try { await api.patch(`/api/questions/${q.id}`, { answer: ans.value, share: share.checked }); toast('Respuesta enviada', 'ok'); } catch (x) { fail(x); } } }, icon('send'), 'Responder'),
            q.status === 'recibido' ? h('button', { class: 'btn ghost sm', onclick: () => api.patch(`/api/questions/${q.id}`, { status: 'atendido' }).catch(fail) }, 'Marcar atendida') : null, h('button', { class: 'btn ghost sm', onclick: () => api.patch(`/api/questions/${q.id}`, { status: 'cerrado' }).catch(fail) }, 'Cerrar'))) : q.answer ? h('p', { class: 'small muted mt' }, 'Respondida: ' + q.answer) : null);
    }));
  }
  async function turnAct(tid, action) { try { await api.patch(`/api/turns/${tid}`, { action }); if (action === 'read') toast('Leyendo en el equipo designado', 'ok'); } catch (x) { fail(x); } }
  function tabTurns() {
    if (!st.turns.length) return empty('hand', 'Sin turnos ni aportes', 'Cuando un estudiante pida la palabra o escriba un aporte, lo verás aquí. Ningún micrófono se activa solo.');
    return h('div', { class: 'list' }, st.turns.map((t) => h('div', { class: `item ${t.status === 'solicitado' ? 'hot' : ''}` }, h('div', { class: 'meta' }, h('span', {}, `${t.author}${t.anonymous ? ' (pidió anonimato al publicar)' : ''} · ${ago(t.created_at)}`), h('span', { class: 'chip line' }, t.status)),
      h('p', { class: 'small strong' }, t.kind === 'palabra' ? '✋ Pide la palabra' : t.text),
      ['solicitado', 'asignado'].includes(t.status) || (t.kind === 'escrito' && !['cancelado'].includes(t.status)) ? h('div', { class: 'row wrap mt', style: { gap: '6px' } },
        t.kind === 'palabra' && t.status === 'solicitado' ? h('button', { class: 'btn sm', onclick: () => turnAct(t.id, 'assign') }, 'Dar la palabra') : null,
        t.kind === 'palabra' && t.status === 'asignado' ? h('button', { class: 'btn sm', onclick: () => turnAct(t.id, 'finish') }, 'Finalizar turno') : null,
        t.kind === 'escrito' && !['publicado'].includes(t.status) ? [h('button', { class: 'btn sm', disabled: !st.tts && false, onclick: () => turnAct(t.id, 'read') }, icon('volume'), 'Leer en voz alta'), h('button', { class: 'btn soft sm', onclick: () => turnAct(t.id, 'publish') }, 'Publicar al grupo')] : null,
        ['solicitado', 'asignado'].includes(t.status) ? h('button', { class: 'btn ghost sm', onclick: () => turnAct(t.id, 'cancel') }, 'Descartar') : null) : null)));
  }
  function tabClar() {
    const { groups, texts } = st.clar; const max = Math.max(1, ...groups.map((g) => g.count));
    if (!groups.length) return empty('chat', 'Sin aclaraciones pendientes', 'Aquí verás cuántas personas piden repetir, ir más despacio o un ejemplo. Nunca verás sus nombres.');
    return [h('div', { class: 'card pad-sm' }, groups.map((g) => h('div', { class: 'bar-row' }, h('span', {}, g.label), h('div', { class: 'b' }, h('i', { style: { width: `${(100 * g.count) / max}%` } })), h('b', {}, g.count))), h('button', { class: 'btn soft sm mt', onclick: async () => { st.clar = await api.post(`/api/classes/${id}/clarifications/resolve`, {}); redraw('aclaraciones'); } }, icon('check'), 'Marcar todo como atendido')),
      texts.length ? h('div', { class: 'list mt' }, texts.map((t) => h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, t.kind === 'termino' ? 'Explicar término' : 'Otra duda'), h('span', {}, ago(t.created_at))), h('p', { class: 'small' }, t.text)))) : null];
  }

  // Actividades
  const kinds = [['comprension', 'Comprobación de comprensión'], ['multiple', 'Opción múltiple'], ['encuesta', 'Encuesta'], ['abierta', 'Pregunta abierta']];
  let draftAct = { kind: 'comprension' };
  function tabActs() {
    const kind = h('select', { class: 'input', 'aria-label': 'Tipo de actividad', onchange: (e) => { draftAct.kind = e.target.value; drawPanel(); } }, kinds.map(([v, l]) => h('option', { value: v, selected: v === draftAct.kind }, l)));
    const prompt = h('input', { class: 'input', placeholder: draftAct.kind === 'comprension' ? '¿Quedó clara la idea de trazabilidad?' : 'Escribe la pregunta…', maxlength: 300 });
    const opts = h('textarea', { class: 'input', placeholder: 'Una opción por línea (2 a 6)', style: { minHeight: '80px' }, hidden: ['abierta', 'comprension'].includes(draftAct.kind) });
    const correct = h('input', { class: 'input', type: 'number', min: 1, max: 6, placeholder: 'N.º de la opción correcta (opcional)', hidden: draftAct.kind !== 'multiple' });
    const mins = h('select', { class: 'input', 'aria-label': 'Duración' }, [['', 'Sin límite de tiempo'], ['1', '1 minuto'], ['2', '2 minutos'], ['5', '5 minutos']].map(([v, l]) => h('option', { value: v }, l)));
    return [h('form', { class: 'card pad-sm col', onsubmit: async (e) => { e.preventDefault(); try { await api.post(`/api/classes/${id}/activities`, { kind: kind.value, prompt: prompt.value, options: opts.value.split('\n'), correct: correct.value ? Number(correct.value) - 1 : undefined, minutes: mins.value || undefined }); toast('Actividad lanzada al grupo', 'ok'); prompt.value = ''; opts.value = ''; } catch (x) { fail(x); } } },
      h('h4', {}, 'Nueva actividad'), kind, prompt, opts, correct, mins, h('button', { class: 'btn' }, icon('send'), 'Lanzar al grupo')),
      h('div', { class: 'list mt' }, st.acts.map((a) => {
        const r = a.results || { total: 0 };
        return h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, `${a.status === 'abierta' ? 'Abierta' : 'Cerrada'}${a.closes_at && a.status === 'abierta' ? ` · cierra ${fmtClock(a.closes_at)}` : ''}`), h('span', { class: 'chip line' }, `${r.total} resp.`)), h('p', { class: 'strong small mb' }, a.prompt),
          a.kind === 'abierta' ? h('div', { class: 'col', style: { gap: '6px' } }, (r.texts || []).slice(0, 12).map((t) => h('p', { class: 'small item', style: { padding: '6px 10px' } }, t))) : a.options.map((o, i) => { const n = r.counts?.[i] || 0; return h('div', { class: 'bar-row' }, h('span', {}, (a.correct === i ? '✓ ' : '') + o), h('div', { class: 'b' }, h('i', { style: { width: `${r.total ? (100 * n) / r.total : 0}%` } })), h('b', {}, n)); }),
          h('div', { class: 'row wrap mt', style: { gap: '6px' } }, a.status === 'abierta' ? [h('button', { class: 'btn sm', onclick: () => api.patch(`/api/activities/${a.id}`, { action: 'close' }).catch(fail) }, 'Cerrar'), h('button', { class: 'btn ghost sm', onclick: () => api.patch(`/api/activities/${a.id}`, { action: 'extend', minutes: 2 }).catch(fail) }, '+2 min')] : null,
            !a.shared ? h('button', { class: 'btn soft sm', onclick: () => api.patch(`/api/activities/${a.id}`, { action: 'share' }).then(() => toast('Resultados compartidos (solo totales)', 'ok')).catch(fail) }, 'Compartir resultados') : h('span', { class: 'chip' }, 'Resultados compartidos')));
      }))];
  }

  // ---------- Pulso de comprensión (plus)
  function gauge(v) {
    const len = 251.3; const val = v == null ? 0 : v; const col = v == null ? 'var(--line)' : v >= 75 ? '#2F9E7A' : v >= 50 ? '#E8A02F' : '#E4572E';
    const d = document.createElement('div'); d.className = 'gauge';
    d.innerHTML = `<svg viewBox="0 0 200 118" role="img" aria-label="Claridad del aula ${v == null ? 'sin datos' : v + ' por ciento'}"><path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="var(--surface-2)" stroke-width="18" stroke-linecap="round"/><path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="${col}" stroke-width="18" stroke-linecap="round" stroke-dasharray="${(len * val) / 100} ${len}"/></svg>`;
    d.append(h('div', { class: 'val', style: { marginTop: '-44px' } }, v == null ? '—' : `${v}%`), h('div', { class: 'cap' }, 'Claridad del aula'));
    return d;
  }
  function tabPulse() {
    const p = st.pulse.live; const cts = p?.counts || { perdi: 0, despacio: 0, repite: 0, entendi: 0 };
    const labels = [['perdi', 'Me perdí', 'lost'], ['despacio', 'Más despacio', 'slow'], ['repite', 'Repite', 'repeat'], ['entendi', 'Entendido', 'smile']];
    return [h('div', { class: 'card pad-sm col' }, gauge(p ? p.clarity : null),
      h('div', { class: 'grid g2' }, labels.map(([k, l, ic]) => h('div', { class: 'item row', style: { padding: '8px 12px' } }, icon(ic), h('span', { class: 'small grow' }, l), h('b', {}, cts[k])))),
      h('p', { class: 'tiny muted center' }, p && p.total ? `${p.total} señales en los últimos ${p.window_s / 60} min · ${p.admitted} personas en la sala` : 'Sin señales todavía. Los estudiantes pueden tocar «Me perdí» en cualquier momento, de forma anónima.')),
    h('h4', { class: 'mt mb' }, 'Momentos de confusión'),
    st.moments.length ? h('div', { class: 'list' }, st.moments.map((m) => h('div', { class: 'item hot' }, h('div', { class: 'meta' }, h('span', {}, `${m.students} personas · minuto ${fmtT(m.t_ms)}`), h('span', {}, ago(m.at))), m.text ? h('p', { class: 'small' }, `«${m.text}»`) : null, h('div', { class: 'row wrap mt', style: { gap: '6px' } }, m.seq ? h('button', { class: 'btn ghost sm', onclick: () => T.scrollToSeq(m.seq) }, 'Ver fragmento') : null, h('button', { class: 'btn sm', onclick: () => checkUnderstanding(m) }, icon('list'), 'Lanzar comprobación'))))) : h('p', { class: 'small muted' }, 'Cuando varias personas se pierdan al mismo tiempo, IncluAula te lo avisa y guarda el fragmento para el repaso dirigido.')];
  }
  async function checkUnderstanding(m) {
    try { await api.post(`/api/classes/${id}/activities`, { kind: 'comprension', prompt: `¿Quedó clara esta idea? «${(m.text || 'la última explicación').slice(0, 150)}»`, minutes: 2 }); toast('Comprobación lanzada por 2 minutos', 'ok'); st.tab = 'actividades'; drawTabs(); drawPanel(); } catch (x) { fail(x); }
  }
  const confStack = h('div', { class: 'alert-stack', 'aria-live': 'assertive' });
  function showConfusion(d) {
    const m = { ...d, at: Date.now() }; st.moments.unshift(m); redraw('pulso');
    const card = h('div', { class: 'alert-card', role: 'alert' }, h('div', { class: 'tt' }, icon('target'), `${d.students} personas se perdieron`), d.text ? h('q', {}, `«${d.text}»`) : null,
      h('div', { class: 'row wrap', style: { gap: '6px' } }, h('button', { class: 'btn sm', onclick: () => { checkUnderstanding(m); card.remove(); } }, 'Lanzar comprobación'), d.seq ? h('button', { class: 'btn ghost sm', onclick: () => T.scrollToSeq(d.seq) }, 'Ver fragmento') : null, h('button', { class: 'btn ghost sm', onclick: () => card.remove() }, 'Entendido')));
    confStack.prepend(card); setTimeout(() => card.remove(), 40000);
  }

  // ---------- Personas
  const waitBar = h('div', { class: 'notice', style: { display: 'none', flexDirection: 'column', alignItems: 'stretch', gap: '8px', borderColor: 'var(--amber)', background: 'var(--amber-soft)' }, role: 'status' });
  let knownWaiting = new Set();
  function drawWaitBar() {
    const w = st.people.filter((p) => p.status === 'waiting');
    w.forEach((p) => { if (!knownWaiting.has(p.id)) { toast(`${p.name} quiere entrar a la clase`); try { navigator.vibrate && navigator.vibrate(120); } catch { /* */ } } });
    knownWaiting = new Set(w.map((p) => p.id));
    waitBar.style.display = w.length ? 'flex' : 'none'; clear(waitBar);
    if (!w.length) return;
    waitBar.append(h('b', {}, `${w.length} ${w.length === 1 ? 'persona espera' : 'personas esperan'} que las admitas`),
      ...w.map((p) => h('div', { class: 'row between wrap' }, h('span', { class: 'strong' }, p.name),
        h('div', { class: 'row', style: { gap: '6px' } }, h('button', { class: 'btn sm', onclick: () => partAct(p.id, 'admit') }, 'Admitir'), h('button', { class: 'btn ghost sm', onclick: () => partAct(p.id, 'reject') }, 'Rechazar')))));
  }
  async function loadPeople() { st.people = (await api.get(`/api/classes/${id}/participants`)).participants; drawWaitBar(); redraw('personas'); }
  const partAct = async (pid, action) => { try { await api.patch(`/api/classes/${id}/participants/${pid}`, { action }); } catch (x) { fail(x); } };
  function tabPeople() {
    const w = st.people.filter((p) => p.status === 'waiting'), a = st.people.filter((p) => p.status === 'admitted');
    return [w.length ? h('div', { class: 'card pad-sm mb' }, h('h4', { class: 'mb' }, `Sala de espera (${w.length})`), h('div', { class: 'list' }, w.map((p) => h('div', { class: 'row between' }, h('span', { class: 'small strong' }, p.name, ' ', h('span', { class: 'chip line' }, p.guest ? 'invitado' : 'estudiante')), h('div', { class: 'row', style: { gap: '6px' } }, h('button', { class: 'btn sm', onclick: () => partAct(p.id, 'admit') }, 'Admitir'), h('button', { class: 'btn ghost sm', onclick: () => partAct(p.id, 'reject') }, 'Rechazar')))))) : null,
      h('div', { class: 'card pad-sm' }, h('h4', { class: 'mb' }, `En la clase (${a.length})`),
        a.length ? h('div', { class: 'list' }, a.map((p) => h('div', { class: 'row between' }, h('span', { class: 'small row', style: { gap: '8px' } }, h('span', { class: 'conn' + (p.online ? '' : ' off'), style: p.online ? {} : { animation: 'none', color: 'var(--muted)' } }, h('i', { style: p.online ? {} : { background: 'var(--line)', animation: 'none' } })), p.name, p.guest ? h('span', { class: 'chip line' }, 'invitado') : null, p.captioner ? h('span', { class: 'chip amber' }, 'apoyo de transcripción') : null),
          h('div', { class: 'row', style: { gap: '4px' } }, h('button', { class: 'btn ghost icon sm', title: p.captioner ? 'Quitar apoyo de transcripción' : 'Nombrar apoyo de transcripción (puede escribir subtítulos)', 'aria-label': 'Apoyo de transcripción', onclick: () => partAct(p.id, p.captioner ? 'captioner_off' : 'captioner_on') }, icon('headset')), h('button', { class: 'btn ghost icon sm', title: 'Quitar de la clase', 'aria-label': 'Quitar de la clase', onclick: async () => { if (await confirmBox('¿Quitar de la clase?', `${p.name} no podrá volver a entrar.`, 'Quitar', true)) partAct(p.id, 'remove'); } }, icon('x')))))) : h('p', { class: 'small muted' }, 'Aún no se une nadie. Comparte el código o el QR.'),
        h('p', { class: 'tiny muted mt' }, 'El apoyo de transcripción es un compañero que escribe subtítulos cuando no hay micrófono ni internet: una alternativa gratuita al subtitulador profesional.'))];
  }

  // ---------- Material
  function tabMats() {
    const title = h('input', { class: 'input', placeholder: 'Título del material' }), url = h('input', { class: 'input', placeholder: 'https://… (enlace)', type: 'url' }), file = h('input', { type: 'file', accept: '.pdf,.png,.jpg,.jpeg,.txt,.docx,.pptx', class: 'input' });
    const add = async () => {
      try {
        if (file.files[0]) {
          const f = file.files[0]; if (f.size > 2 * 1024 * 1024) return toast('El archivo supera los 2 MB.', 'err');
          const data = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result.split(',')[1]); fr.onerror = rej; fr.readAsDataURL(f); });
          await api.post(`/api/classes/${id}/materials`, { title: title.value || f.name, filename: f.name, data });
        } else await api.post(`/api/classes/${id}/materials`, { title: title.value, url: url.value });
        title.value = url.value = file.value = ''; toast('Material compartido', 'ok'); st.mats = (await api.get(`/api/classes/${id}/materials`)).materials; redraw('material');
      } catch (x) { fail(x); }
    };
    return [h('div', { class: 'card pad-sm col' }, h('h4', {}, 'Compartir material'), title, url, h('div', { class: 'divider' }, 'o sube un archivo'), file, h('p', { class: 'tiny muted' }, 'PDF, PNG, JPG, TXT, DOCX o PPTX de hasta 2 MB. Se valida el tipo real del archivo.'), h('button', { class: 'btn', onclick: add }, icon('upload'), 'Compartir')),
      h('div', { class: 'list mt' }, st.mats.map((m) => h('div', { class: 'item row' }, icon(m.kind === 'enlace' ? 'link' : 'file'), h('div', { class: 'grow small strong' }, m.title), h('button', { class: 'btn ghost icon sm', 'aria-label': 'Eliminar', onclick: async () => { await api.del(`/api/materials/${m.id}`); st.mats = st.mats.filter((x) => x.id !== m.id); redraw('material'); } }, icon('trash')))))];
  }

  // ---------- tiempo real
  const upsert = (arr, x) => { const i = arr.findIndex((y) => y.id === x.id); if (i >= 0) arr[i] = x; else arr.unshift(x); };
  const stream = connectStream(id, {
    segment: (s) => T.add(s), partial: (d) => T.setPartial(d.text), segment_edit: (d) => T.update(d.id, d.text),
    state: (d) => { if (d.status === 'suspendida') { toast('El administrador suspendió esta clase. Revisa el motivo en Mis clases.', 'err'); return go('#/clases'); } st.status = d.status; T.setPartial(''); drawState(); },
    presence: (d) => { st.online = d.online; clear(presence).append(icon('users'), `${d.online} conectado${d.online === 1 ? '' : 's'}`); },
    participants: () => loadPeople(),
    question: (q) => { if (!st.qs.find((x) => x.id === q.id)) toast(`Nueva pregunta de ${q.author}`); upsert(st.qs, q); redraw('preguntas'); },
    turn: (t) => { if (!st.turns.find((x) => x.id === t.id) && t.kind === 'palabra') toast(`${t.author} pide la palabra`); upsert(st.turns, t); redraw('turnos'); },
    clarifications: (d) => { st.clar = d; redraw('aclaraciones'); },
    activity: (a) => { upsert(st.acts, a); redraw('actividades'); }, activity_stats: (d) => { const a = st.acts.find((x) => x.id === d.id); if (a) { a.results = d.results; redraw('actividades'); } },
    pulse: (d) => { st.pulse.live = d; redraw('pulso'); }, confusion: showConfusion, tts: speak, tts_stop: () => { try { speechSynthesis.cancel(); } catch { /* */ } },
    insights: (d) => { st.ins = d; },
  }, async (ok, reopened) => { conn.className = `conn${ok ? '' : ' off'}`; clear(conn).append(h('i'), ok ? 'Conectado' : 'Reconectando…'); if (ok && reopened) { const r = await api.get(`/api/classes/${id}/segments?after=${T.lastSeq}`).catch(() => null); r && r.segments.forEach(T.add); loadPeople(); } });

  // ---------- armado de la página
  const head = h('div', { class: 'class-h' }, h('div', {}, h('div', { class: 'tiny muted strong', style: { textTransform: 'uppercase', letterSpacing: '.05em' } }, c.course), h('h1', {}, c.title)), h('div', { class: 'row wrap' }, pill, presence, conn));
  const codeBar = h('div', { class: 'card row between wrap' },
    h('div', { class: 'row wrap' }, h('div', {}, h('div', { class: 'tiny muted strong' }, 'CÓDIGO DE LA CLASE'), h('div', { class: 'room-code' }, c.code)),
      h('button', { class: 'btn ghost sm', onclick: () => copy(c.code, 'Código copiado') }, icon('copy'), 'Código'), h('button', { class: 'btn ghost sm', onclick: () => copy(joinUrl(location.origin, c.code), 'Enlace copiado') }, icon('link'), 'Enlace'), h('button', { class: 'btn soft sm', onclick: () => qrModal(c) }, icon('qr'), 'Mostrar QR')), stateBtns);
  const grid = h('div', { class: 'live-grid' }, h('div', { class: 'main-col col' }, T.el), h('aside', { class: 'side-col', 'aria-label': 'Herramientas' }, tabsEl, panel));
  page(c.course, h('div', { class: 'col' }, head, waitBar, codeBar, sourceBox, speakBar, grid, confStack));
  drawState(); drawTabs(); drawPanel(); setMic('off', 'Micrófono apagado');
  if (c.status === 'en_vivo') { if (st.source === 'mic') startLevel().then((ok) => ok && startRecognition()); }

  Promise.all([api.get(`/api/classes/${id}/questions`), api.get(`/api/classes/${id}/turns`), api.get(`/api/classes/${id}/clarifications`), api.get(`/api/classes/${id}/activities`), api.get(`/api/classes/${id}/pulse`)]).then(([q, t, cl, a, p]) => {
    st.qs = q.questions; st.turns = t.turns; st.clar = cl; st.acts = a.activities; st.pulse = p; drawTabs(); drawPanel();
  }).catch(fail);
  loadPeople();
  return { cleanup: () => { stream.close(); stopRecognition(); stopLevel(); demoRun = false; try { speechSynthesis.cancel(); } catch { /* */ } } };
}
