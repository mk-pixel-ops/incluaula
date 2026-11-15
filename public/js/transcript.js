// Componente de transcripción reutilizable (clase en vivo y revisión): línea de tiempo, búsqueda, tamaño y seguimiento.
import { h, icon, fmtT, highlight, clear, prefs, savePrefs, api, fail, toast } from './core.js';
import { termNodes, MARKS } from './plus.js';

export function createTranscript({ actions, follow = true, tall = false, searchable = true, live = false, tools = [], marksOf = null, emptyText = 'La transcripción aparecerá aquí cuando empiece la clase.' } = {}) {
  const rows = new Map(); // id -> { seg, el, p }
  let terms = [];
  let query = '', following = follow, partialEl = null, lastSeq = 0;
  const body = h('div', { class: `tr-body${tall ? ' tall' : ''}`, tabindex: '0', role: 'log', 'aria-label': 'Transcripción de la clase', 'aria-live': 'off' });
  const emptyEl = h('p', { class: 'muted center', style: { padding: '40px 10px' } }, emptyText);
  body.append(emptyEl);
  const jump = h('button', { class: 'btn amber sm', hidden: true, onclick: () => { following = true; toBottom(); jump.hidden = true; } }, icon('arrow-r'), 'Ir al presente');
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Buscar en la clase…', 'aria-label': 'Buscar en la transcripción', oninput: (e) => setQuery(e.target.value) });
  const count = h('span', { class: 'tiny muted' });
  const size = (d) => () => { const n = Math.min(40, Math.max(14, prefs().fontSize + d)); savePrefs({ fontSize: n }); };
  const bar = h('div', { class: 'tr-bar' },
    searchable ? h('div', { class: 'search' }, icon('search'), search) : h('span', { class: 'grow' }),
    ...tools,
    h('button', { class: 'btn ghost sm icon', title: 'Texto más pequeño', 'aria-label': 'Texto más pequeño', onclick: size(-2) }, h('span', { style: { fontSize: '.8rem', fontWeight: 800 } }, 'A−')),
    h('button', { class: 'btn ghost sm icon', title: 'Texto más grande', 'aria-label': 'Texto más grande', onclick: size(2) }, h('span', { style: { fontSize: '1.05rem', fontWeight: 800 } }, 'A+')));
  const foot = h('div', { class: 'tr-foot' }, count, jump);
  const el = h('div', { class: 'card tr-card' }, bar, body, live ? foot : null);

  const toBottom = () => { body.scrollTop = body.scrollHeight; };
  body.addEventListener('scroll', () => {
    const near = body.scrollHeight - body.scrollTop - body.clientHeight < 80;
    if (live) { if (!near && following) { following = false; } jump.hidden = near || !rows.size; }
  });

  function makeRow(seg) {
    const p = h('p', {}); const acts = h('div', { class: 'acts' });
    const row = h('div', { class: 'seg', id: `seg-${seg.seq}`, 'data-seq': seg.seq }, h('time', {}, fmtT(seg.t_ms)), p, acts);
    const r = { seg, el: row, p, acts };
    fill(r); return r;
  }
  function fill(r) {
    const base = highlight(r.seg.text, query);
    clear(r.p).append(...(terms.length ? base.flatMap((n) => (typeof n === 'string' ? termNodes(n, terms) : [n])) : base));
    r.p.classList.toggle('dud', !!r.seg.low); r.p.title = r.seg.low ? 'El reconocimiento tuvo poca seguridad en esta frase y puede tener errores.' : '';
    if (marksOf) { const ks = marksOf(r.seg); MARKS.forEach(([k, , label, cls]) => r.el.classList.toggle(cls, ks.has(k))); [...ks].forEach((k) => r.p.append(' ', h('span', { class: 'mk-chip' }, MARKS.find((m) => m[0] === k)[2]))); }
    if (r.seg.edited) r.p.append(' ', h('span', { class: 'ed', title: 'Editado por el docente. Toca para ver el original.', role: 'button', tabindex: '0', onclick: async () => { try { const o = await api.get(`/api/segments/${r.seg.id}/original`); toast(`Original: «${o.original}»`, '', 9000); } catch (x) { fail(x); } } }, '(editado)'));
    clear(r.acts); if (actions) r.acts.append(...actions(r.seg).filter(Boolean));
    r.el.hidden = !!query && !r.seg.text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(query.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase());
  }
  function refreshCount() {
    if (!query) { count.textContent = rows.size ? `${rows.size} fragmentos` : ''; return; }
    const n = [...rows.values()].filter((r) => !r.el.hidden).length; count.textContent = `${n} coincidencia${n === 1 ? '' : 's'}`;
  }
  function add(seg) {
    if (rows.has(seg.id)) return;
    emptyEl.remove();
    const r = makeRow(seg); rows.set(seg.id, r);
    if (partialEl) partialEl.before(r.el); else body.append(r.el);
    lastSeq = Math.max(lastSeq, seg.seq);
    [...rows.values()].forEach((x) => x.el.classList.remove('latest')); if (live) r.el.classList.add('latest');
    refreshCount();
    if (following && !query) toBottom(); else if (live && !following) jump.hidden = false;
  }
  function setAll(list) { rows.clear(); body.replaceChildren(); partialEl = null; if (!list.length) body.append(emptyEl); list.forEach(add); }
  function update(id, text) { const r = rows.get(id); if (!r) return; r.seg.text = text; r.seg.edited = true; r.seg.low = false; fill(r); }
  function setPartial(text) {
    if (!text) { partialEl && partialEl.remove(); partialEl = null; return; }
    emptyEl.remove();
    if (!partialEl) { partialEl = h('div', { class: 'seg partial', 'aria-hidden': 'true' }, h('time', {}, ''), h('p', {}), h('span')); body.append(partialEl); }
    partialEl.querySelector('p').textContent = text;
    if (following && !query) toBottom();
  }
  function setQuery(q) { query = q.trim(); rows.forEach(fill); refreshCount(); }
  function scrollToSeq(seq) {
    const r = [...rows.values()].find((x) => x.seg.seq === Number(seq)); if (!r) return false;
    if (r.el.hidden) { search.value = ''; setQuery(''); }
    following = false; r.el.scrollIntoView({ block: 'center', behavior: 'smooth' }); r.el.classList.remove('target'); void r.el.offsetWidth; r.el.classList.add('target'); return true;
  }
  const redraw = () => rows.forEach(fill);
  const refresh = (id) => { const r = rows.get(id); if (r) fill(r); };
  const setTerms = (t) => { terms = t || []; redraw(); };
  return { el, body, add, setAll, update, refresh, setTerms, setPartial, scrollToSeq, setQuery, redraw, get size() { return rows.size; }, get lastSeq() { return lastSeq; }, rows, setFollow: (v) => { following = v; } };
}
