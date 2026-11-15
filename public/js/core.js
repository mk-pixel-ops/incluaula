// Núcleo del cliente: DOM seguro (sin innerHTML con datos de usuario), API, modales, preferencias y tiempo real.
export const S = { user: null, settings: {}, alerts: 0 };

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (['value', 'checked', 'disabled', 'selected', 'hidden', 'open'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const k of kids.flat(Infinity)) { if (k == null || k === false) continue; el.append(k instanceof Node ? k : document.createTextNode(String(k))); }
}
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const clear = (el) => { el.replaceChildren(); return el; };
export const esc = (s) => String(s ?? '');

// ---------- Íconos (trazo, propios) ----------
const P = {
  mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  'mic-off': '<path d="M3 3l18 18M9 9v2a3 3 0 0 0 5 2M15 9V6a3 3 0 0 0-5.7-1.3M5 11a7 7 0 0 0 11 5.7M19 11a7 7 0 0 1-.7 3M12 18v3"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>', pause: '<path d="M8 5v14M16 5v14"/>', stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.3c2.2.6 3.5 2.4 3.5 5.7"/>',
  chat: '<path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4V6a1 1 0 0 1 1-1z"/>', help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01"/>',
  hand: '<path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V11M11 10V4a1.5 1.5 0 0 1 3 0v6M14 10V5.5a1.5 1.5 0 0 1 3 0V13M8 12l-2-2a1.6 1.6 0 0 0-2.3 2.2L8 18.5c1.2 1.6 2.700 2.500 5 2.500 3.500 0 6-2.500 6-6.500V13"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.500 2h-15zM10 21h4"/>', search: '<circle cx="11" cy="11" r="6.500"/><path d="M20 20l-4.200-4.200"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>', print: '<path d="M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M4.500 12.500l5 5 10-11"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', eye: '<path d="M2 12s3.600-7 10-7 10 7 10 7-3.600 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  'eye-off': '<path d="M3 3l18 18M10.600 6.100A9.500 9.500 0 0 1 12 6c6.400 0 10 6 10 6a17 17 0 0 1-3.200 3.800M6.500 7.700C3.800 9.500 2 12 2 12s3.600 7 10 7c1.700 0 3.200-.4 4.500-1M9.900 10a3 3 0 0 0 4.100 4.100"/>',
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>', book: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11"/>', cog: '<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1.300l2-1.600-2-3.400-2.400 1a7 7 0 0 0-2.200-1.300L14 3h-4l-.3 2.400a7 7 0 0 0-2.200 1.300l-2.400-1-2 3.400 2 1.600A7 7 0 0 0 5 12c0 .4 0 .9.100 1.300l-2 1.600 2 3.400 2.400-1a7 7 0 0 0 2.200 1.300L10 21h4l.3-2.400a7 7 0 0 0 2.200-1.300l2.400 1 2-3.400-2-1.600c.1-.4.100-.9.100-1.300z"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6z"/><path d="M8.500 12l2.500 2.500 4.500-5"/>', chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  out: '<path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9"/>', qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h3v3h-3zM20 14v2M14 20h3M20 18v2"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>', volume: '<path d="M4 9v6h4l5 4V5L8 9zM16.500 8.500a5 5 0 0 1 0 7M19 6a8.500 8.500 0 0 1 0 12"/>',
  archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/>',
  pencil: '<path d="M4 20l1-4L16.500 4.500a2 2 0 0 1 3 3L8 19z"/>', trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>', star: '<path d="M12 3.500l2.700 5.500 6 .9-4.400 4.200 1 6L12 17.200 6.700 20.100l1-6L3.300 9.900l6-.9z"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 12.500a10.500 10.500 0 0 1 14 0M8.500 16a5.500 5.500 0 0 1 7 0M12 19.500h.01"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', send: '<path d="M21 3L3 10.500l7 3 3 7zM10 13.500L21 3"/>',
  bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.500 10.900c.6.500 1 1.200 1 2V16h5v-.100c0-.800.400-1.500 1-2A6 6 0 0 0 12 3z"/>', flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>', link: '<path d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1"/>',
  upload: '<path d="M12 16V5M7 9l5-5 5 5M5 20h14"/>', sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.500 1.500M17.500 17.500L19 19M5 19l1.500-1.500M17.500 6.500L19 5"/>',
  moon: '<path d="M20 14.500A8.500 8.500 0 1 1 9.500 4a7 7 0 0 0 10.500 10.500z"/>', text: '<path d="M4 7V5h16v2M12 5v14M9 19h6"/>', lost: '<circle cx="12" cy="12" r="9"/><path d="M8.500 9.500h.01M15.500 9.500h.01M8.500 16c1-1.500 2.200-2 3.500-2s2.500.5 3.500 2"/>',
  slow: '<path d="M3 15a9 9 0 0 1 18 0M12 15l4-5M6 15h.01M18 15h.01M12 8v.01"/>', repeat: '<path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4"/>', smile: '<circle cx="12" cy="12" r="9"/><path d="M8.500 9.500h.01M15.500 9.500h.01M8 14c1 2 2.300 3 4 3s3-1 4-3"/>',
  alert: '<path d="M12 3l10 18H2zM12 10v5M12 18h.01"/>', zap: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>', globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>', lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.500 6h.01M3.500 12h.01M3.500 18h.01"/>', file: '<path d="M6 3h8l5 5v13H6zM14 3v5h5"/>', user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.500-6 8-6s8 2 8 6"/>', menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  headset: '<path d="M4 14v-2a8 8 0 0 1 16 0v2M4 14h3v5H4zM17 14h3v5h-3z"/>', keyboard: '<rect x="2.500" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>', refresh: '<path d="M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>', vibrate: '<rect x="8" y="3" width="8" height="18" rx="2"/><path d="M4 8v8M20 8v8M2 10.500v3M22 10.500v3"/>', 'arrow-r': '<path d="M5 12h14M13 6l6 6-6 6"/>', 'chevron': '<path d="M9 6l6 6-6 6"/>',
};
export function icon(name, cls = '') {
  const s = document.createElement('span');
  s.className = `ic ${cls}`.trim(); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `<svg viewBox="0 0 24 24">${P[name] || P.alert}</svg>`; // contenido estático propio
  return s;
}

export const logoSvg = () => {
  const i = document.createElement('img'); i.src = '/img/mark.png'; i.alt = ''; i.width = 38; i.height = 38; i.className = 'logo-mark'; i.setAttribute('aria-hidden', 'true'); return i;
};

// ---------- API ----------
export async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-incluaula': '1' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { const e = new Error('Sin conexión con el servidor. Revisa tu red e inténtalo otra vez.'); e.status = 0; throw e; }
  let data = null; try { data = await res.json(); } catch { /* sin cuerpo */ }
  if (!res.ok) {
    const e = new Error((data && data.error) || 'Algo salió mal. Intenta de nuevo.'); e.status = res.status; e.data = data;
    if (res.status === 401 && S.user && !url.includes('/auth/')) { S.user = null; go('#/ingresar'); }
    throw e;
  }
  return data;
}
api.get = (u) => api('GET', u); api.post = (u, b = {}) => api('POST', u, b); api.patch = (u, b = {}) => api('PATCH', u, b); api.put = (u, b = {}) => api('PUT', u, b); api.del = (u) => api('DELETE', u);

// ---------- Avisos ----------
export function toast(msg, kind = '', ms = 4200) {
  const box = $('#toasts');
  const t = h('div', { class: `toast ${kind}`, role: kind === 'err' ? 'alert' : 'status' }, icon(kind === 'err' ? 'alert' : kind === 'ok' ? 'check' : 'bell'), h('div', {}, msg));
  box.append(t); setTimeout(() => t.remove(), ms);
}
// Archivar / restaurar y eliminación definitiva (pide correo y contraseña de un administrador)
export async function archiveClass(c, on = true) {
  if (on && !(await confirmBox('¿Archivar la clase?', 'Dejará de aparecer en tus listas y en las de los estudiantes, pero no se borra nada. Podrás restaurarla cuando quieras.', 'Archivar'))) return false;
  try { await api.post(`/api/classes/${c.id}/archive`, { archived: on }); toast(on ? 'Clase archivada' : 'Clase restaurada', 'ok'); return true; } catch (x) { fail(x); return false; }
}
export function deleteClassModal(c, onDone) {
  const email = h('input', { class: 'input', type: 'email', autocomplete: 'off', placeholder: 'correo del administrador', required: true, 'aria-label': 'Correo del administrador' });
  const pass = h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: 'contraseña del administrador', required: true, 'aria-label': 'Contraseña del administrador' });
  const m = modal('Eliminar definitivamente', h('form', { class: 'col', id: 'delf', onsubmit: async (e) => { e.preventDefault(); try { await api.post(`/api/classes/${c.id}/delete`, { admin_email: email.value, admin_password: pass.value }); m.close(); toast('Clase eliminada. Quedó un resumen en la auditoría.', 'ok'); onDone && onDone(); } catch (x) { pass.value = ''; fail(x); } } },
    h('p', { class: 'small' }, `Se borrarán la transcripción, preguntas, resultados y notas de «${c.title}». No se puede deshacer.`),
    h('p', { class: 'small muted' }, 'Para confirmar, un administrador debe escribir su correo y contraseña. En la auditoría solo quedará un resumen de lo que se eliminó, no el contenido.'),
    h('label', { class: 'field' }, h('span', {}, 'Correo del administrador'), email), h('label', { class: 'field' }, h('span', {}, 'Contraseña del administrador'), pass)),
    { actions: [h('button', { class: 'btn ghost', type: 'button', onclick: () => m.close() }, 'Cancelar'), h('button', { class: 'btn danger', type: 'submit', form: 'delf' }, 'Eliminar definitivamente')] });
}
export const fail = (e) => toast(e.message || String(e), 'err', 5500);

export function modal(title, body, { actions = [], wide = false, onClose } = {}) {
  const prev = document.activeElement;
  const close = () => { ov.remove(); document.removeEventListener('keydown', key); prev && prev.focus && prev.focus(); onClose && onClose(); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  const ov = h('div', { class: 'overlay', onclick: (e) => { if (e.target === ov) close(); } },
    h('div', { class: `modal${wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'modal-h' }, h('h2', {}, title), h('button', { class: 'btn ghost icon sm', 'aria-label': 'Cerrar', onclick: close }, icon('x'))),
      body, actions.length ? h('div', { class: 'modal-f' }, actions) : null));
  document.body.append(ov); document.addEventListener('keydown', key);
  const f = ov.querySelector('input,textarea,select,button.btn:not(.icon)'); f && setTimeout(() => f.focus(), 30);
  return { close, el: ov };
}
export function confirmBox(title, text, okLabel = 'Confirmar', danger = false) {
  return new Promise((res) => {
    const m = modal(title, h('p', {}, text), {
      onClose: () => res(false),
      actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'), h('button', { class: `btn ${danger ? 'danger' : ''}`, onclick: () => { res(true); m.close(); } }, okLabel)],
    });
  });
}

export function askText(title, label, { placeholder = '', max = 160, okLabel = 'Enviar', multiline = false } = {}) {
  return new Promise((res) => {
    const inp = multiline ? h('textarea', { class: 'input', maxlength: max, placeholder }) : h('input', { class: 'input', maxlength: max, placeholder });
    let done = false;
    const submit = () => { const v = inp.value.trim(); if (!v) return; done = true; res(v); m.close(); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !multiline) { e.preventDefault(); submit(); } });
    const m = modal(title, h('div', { class: 'field' }, h('label', {}, label), inp), { onClose: () => { if (!done) res(null); }, actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'), h('button', { class: 'btn', onclick: submit }, okLabel)] });
  });
}

// ---------- Formatos ----------
export const pad = (n) => String(n).padStart(2, '0');
export const fmtT = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`; };
export const fmtDate = (t) => (t ? new Date(t).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const fmtDateTime = (t) => (t ? new Date(t).toLocaleString('es-PE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const fmtClock = (t) => new Date(t).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });
export function ago(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'hace un momento'; if (s < 3600) return `hace ${Math.round(s / 60)} min`; if (s < 86400) return `hace ${Math.round(s / 3600)} h`; return `hace ${Math.round(s / 86400)} d`;
}
export const initials = (n) => String(n || '?').split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
export const STATUS = {
  borrador: ['Borrador', 'off'], programada: ['Programada', 'off'], en_espera: ['Sala abierta', 'wait'], en_vivo: ['En vivo', 'live'], pausada: ['Pausada', 'wait'], finalizada: ['Finalizada', 'ok'],
};
export function statusPill(st) {
  const [label, cls] = STATUS[st] || [st, 'off'];
  return h('span', { class: `pill ${cls}` }, h('span', { class: 'dot' }), label);
}
// Resalta un término dentro de un texto sin usar innerHTML
export function highlight(text, term, cls = 'q') {
  if (!term) return [text];
  const strip = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const nt = strip(term);
  const out = []; let i = 0; const nText = strip(text);
  if (nText.length !== text.length) return [text];
  for (;;) { const k = nText.indexOf(nt, i); if (k < 0) break; out.push(text.slice(i, k), h('mark', { class: cls }, text.slice(k, k + nt.length))); i = k + nt.length; }
  out.push(text.slice(i)); return out;
}
export function download(name, text, type = 'text/plain') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` })), download: name }); document.body.append(a); a.click(); a.remove();
}
export function copy(text, ok = 'Copiado') {
  (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => toast(ok, 'ok'), () => {
    const ta = h('textarea', { value: text, style: { position: 'fixed', opacity: 0 } }); document.body.append(ta); ta.select(); try { document.execCommand('copy'); toast(ok, 'ok'); } catch { toast('No se pudo copiar', 'err'); } ta.remove();
  });
}
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Preferencias de accesibilidad ----------
const LS = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } } };
export const store = LS;
export const DEFAULT_PREFS = { fontSize: 22, contrast: 'normal', theme: 'sistema', density: 'normal', autoscroll: true, focus: false, vibrate: true, reduceMotion: false, dyslexia: false };
export function prefs() { return { ...DEFAULT_PREFS, ...LS.get('incluaula_prefs', {}), ...(S.user?.prefs || {}) }; }
export function applyPrefs(p = prefs()) {
  const r = document.documentElement;
  const dark = p.theme === 'oscuro' || (p.theme === 'sistema' && matchMedia('(prefers-color-scheme: dark)').matches);
  r.dataset.theme = dark ? 'oscuro' : 'claro'; r.dataset.contrast = p.contrast; r.dataset.density = p.density;
  r.dataset.dyslexia = p.dyslexia ? '1' : '0'; r.dataset.motion = p.reduceMotion ? 'reducir' : 'normal';
  r.style.setProperty('--read-size', `${p.fontSize}px`);
  const m = $('meta[name=theme-color]'); if (m) m.content = dark ? '#071E29' : '#0F4C69';
}
export async function savePrefs(patch) {
  const next = { ...prefs(), ...patch };
  LS.set('incluaula_prefs', next); applyPrefs(next);
  if (S.user) { try { const r = await api.patch('/api/me', { prefs: patch }); S.user = r.user; } catch { /* se conserva localmente */ } }
}

// ---------- Enrutador ----------
const routes = []; let cleanup = null; let navToken = 0;
export const route = (pattern, view, opts = {}) => { const keys = []; const re = new RegExp('^' + pattern.replace(/:([a-z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$'); routes.push({ re, keys, view, opts }); };
export const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };
export const here = () => location.hash.replace(/^#/, '') || '/';
export async function render() {
  const path = here().split('?')[0]; const token = ++navToken;
  if (cleanup) { try { cleanup(); } catch { /* */ } cleanup = null; }
  document.querySelectorAll('.alert-stack').forEach((n) => n.remove());
  for (const r of routes) {
    const m = r.re.exec(path); if (!m) continue;
    const params = {}; r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
    if (r.opts.auth && !S.user) { sessionStorage.setItem('incluaula_return', location.hash); return go('#/ingresar'); }
    if (r.opts.roles && S.user && !r.opts.roles.includes(S.user.role)) return go('#/inicio');
    try {
      const out = await r.view(params);
      if (token !== navToken) { out && out.cleanup && out.cleanup(); return; }
      cleanup = out && out.cleanup; window.scrollTo(0, 0);
    } catch (e) { if (token === navToken) errorView(e); }
    return;
  }
  errorView(new Error('No encontramos esta página.'));
}
function errorView(e) {
  const root = $('#app'); clear(root);
  root.append(h('div', { class: 'wait-room' }, icon('alert', 'big'), h('h1', {}, 'Ups, algo no salió bien'), h('p', { class: 'muted' }, e.message), h('a', { class: 'btn', href: '#/inicio' }, 'Volver al inicio')));
}

// ---------- Tiempo real (SSE) con reconexión ----------
const EVENTS = ['hello', 'segment', 'partial', 'segment_edit', 'state', 'presence', 'participants', 'participant_status', 'question', 'shared_answer', 'clarifications', 'turn', 'contribution', 'tts', 'tts_stop', 'activity', 'activity_stats', 'pulse', 'confusion', 'alert', 'insights', 'material', 'published'];
export function connectStream(classId, on, onConn) {
  let es, closed = false, opened = false;
  const open = () => {
    es = new EventSource(`/api/classes/${classId}/stream`);
    es.onopen = () => { onConn && onConn(true, opened); opened = true; };
    es.onerror = () => { onConn && onConn(false); if (es.readyState === 2 && !closed) setTimeout(open, 2000); };
    for (const t of EVENTS) es.addEventListener(t, (ev) => { let d = {}; try { d = JSON.parse(ev.data); } catch { /* */ } on[t] && on[t](d, ev); on['*'] && on['*'](t, d); });
  };
  open();
  return { close: () => { closed = true; es && es.close(); } };
}

// Pitido corto accesible para alertas (opcional, desactivado si el usuario reduce movimiento)
export function vibrate(p = [220, 90, 220]) { try { if (navigator.vibrate) navigator.vibrate(p); } catch { /* */ } }
