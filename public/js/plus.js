// Plus de comprensión: marcas por frase, términos técnicos con definición y búsqueda externa.
import { h, icon, api, fail, toast, modal, clear, fmtT } from './core.js';

export const MARKS = [['no_entendi', 'help', 'No entendí', 'mk-no'], ['importante', 'zap', 'Importante', 'mk-imp'], ['examen', 'target', 'Para el examen', 'mk-exa']];
export const markLabel = (k) => (MARKS.find((m) => m[0] === k) || [])[2] || k;

// ---------- marcas personales (por frase) ----------
export function createMarks(classId, onChange) {
  const mine = new Map(); // segment_id -> Set(kind)
  const api_ = {
    mine,
    async load() { try { const r = await api.get(`/api/classes/${classId}/marks`); mine.clear(); (r.mine || []).forEach((m) => { if (!mine.has(m.segment_id)) mine.set(m.segment_id, new Set()); mine.get(m.segment_id).add(m.kind); }); } catch { /* sin marcas */ } },
    kinds: (segId) => mine.get(segId) || new Set(),
    async toggle(seg, kind) {
      const on = !api_.kinds(seg.id).has(kind);
      try {
        await api.post(`/api/segments/${seg.id}/mark`, { kind, on });
        if (!mine.has(seg.id)) mine.set(seg.id, new Set());
        on ? mine.get(seg.id).add(kind) : mine.get(seg.id).delete(kind);
        onChange && onChange(seg);
        if (on) toast(kind === 'no_entendi' ? 'Marcada. La verás en «Mis marcas» para repasarla; el docente solo ve cuántas personas la marcaron.' : 'Marcada en «Mis marcas»', 'ok');
      } catch (x) { fail(x); }
    },
    buttons(seg) {
      return MARKS.map(([k, ic, label]) => h('button', { class: 'btn ghost icon sm', title: `Marcar: ${label}`, 'aria-label': `Marcar «${label}»`, 'aria-pressed': api_.kinds(seg.id).has(k), onclick: () => api_.toggle(seg, k) }, icon(ic)));
    },
  };
  return api_;
}

// ---------- términos técnicos ----------
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function termNodes(text, terms) {
  if (!terms || !terms.length) return [text];
  const list = [...terms].sort((a, b) => b.term.length - a.term.length);
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(${list.map((t) => esc(t.term)).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
  const out = []; let i = 0; let m;
  while ((m = re.exec(text))) {
    const t = list.find((x) => x.term.toLowerCase() === m[1].toLowerCase());
    out.push(text.slice(i, m.index), h('button', { type: 'button', class: 'term', title: 'Toca para ver qué significa', onclick: () => termCard(t || { term: m[1], definition: '' }) }, m[1]));
    i = m.index + m[1].length;
  }
  out.push(text.slice(i));
  return out;
}

export function termCard(t) {
  const q = encodeURIComponent(t.term);
  const link = (href, label) => h('a', { class: 'btn soft', href, target: '_blank', rel: 'noopener noreferrer' }, icon('arrow-r'), label);
  const m = modal(t.term, h('div', { class: 'col' },
    t.definition ? h('p', {}, t.definition) : h('p', { class: 'muted' }, 'Tu docente todavía no escribió una definición para este término.'),
    h('div', { class: 'row wrap' }, link(`https://www.google.com/search?q=${q}`, 'Buscar en Google'), link(`https://es.wikipedia.org/w/index.php?search=${q}`, 'Buscar en Wikipedia')),
    h('p', { class: 'tiny muted' }, 'Se abre en otra pestaña y solo se envía la palabra del término, nunca el contenido de la clase.')),
  { actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cerrar')] });
}

// Editor del docente: términos del curso con su definición breve
export function glossaryEditor(classId, terms, onSaved) {
  const rows = terms.map((t) => ({ ...t }));
  const box = h('div', { class: 'col' });
  const draw = () => {
    clear(box).append(...rows.map((r, i) => h('div', { class: 'gl-row' },
      h('input', { class: 'input', value: r.term, maxlength: 60, placeholder: 'Término', 'aria-label': 'Término', oninput: (e) => { r.term = e.target.value; } }),
      h('input', { class: 'input', value: r.definition, maxlength: 240, placeholder: 'Definición breve (opcional)', 'aria-label': `Definición de ${r.term}`, oninput: (e) => { r.definition = e.target.value; } }),
      h('button', { class: 'btn ghost icon sm', 'aria-label': 'Quitar término', onclick: () => { rows.splice(i, 1); draw(); } }, icon('x')))),
    h('button', { class: 'btn ghost sm', onclick: () => { rows.push({ term: '', definition: '' }); draw(); } }, icon('plus'), 'Agregar término'));
  };
  draw();
  const m = modal('Términos técnicos del curso', h('div', { class: 'col' }, h('p', { class: 'small muted' }, 'Los estudiantes pueden tocar estas palabras en la transcripción para ver tu definición y buscarlas en Google. También ayudan al reconocedor de voz.'), box), {
    wide: true, actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'), h('button', { class: 'btn', onclick: async () => { try { const r = await api.put(`/api/classes/${classId}/glossary`, { terms: rows.filter((x) => x.term.trim()) }); m.close(); toast('Términos guardados', 'ok'); onSaved && onSaved(r.terms); } catch (x) { fail(x); } } }, 'Guardar')],
  });
}
export async function loadTerms(classId) { try { return (await api.get(`/api/classes/${classId}/glossary`)).terms; } catch { return []; } }

// ---------- vista del docente: frases más marcadas ----------
export async function topMarksCard(classId, go) {
  let top = [];
  try { top = (await api.get(`/api/classes/${classId}/marks`)).top || []; } catch { return null; }
  if (!top.length) return h('div', { class: 'card mb' }, h('div', { class: 'card-h' }, h('h3', {}, icon('help'), 'Frases marcadas por el grupo')), h('p', { class: 'small muted' }, 'Nadie marcó frases todavía. Cuando los estudiantes usen «No entendí», «Importante» o «Para el examen», aquí verás cuáles fueron, sin nombres.'));
  return h('div', { class: 'card mb' }, h('div', { class: 'card-h' }, h('h3', {}, icon('help'), 'Frases marcadas por el grupo')), h('p', { class: 'small muted mb' }, 'Anónimo: solo cuántas personas marcaron cada frase. Las de «No entendí» van primero, son buenas candidatas para repetir en la próxima clase.'),
    h('div', { class: 'list' }, top.map((x) => h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, `Minuto ${fmtT(x.t_ms)}`), h('span', { class: 'row', style: { gap: '6px' } }, x.no_entendi ? h('span', { class: 'chip danger' }, `${x.no_entendi} No entendí`) : null, x.importante ? h('span', { class: 'chip' }, `${x.importante} Importante`) : null, x.examen ? h('span', { class: 'chip amber' }, `${x.examen} Para el examen`) : null)), h('p', {}, `«${x.text}»`)))));
}

// ---------- vista del estudiante: mis marcas ----------
export async function myMarksView(classId, segs) {
  const r = await api.get(`/api/classes/${classId}/marks`);
  const by = new Map(); (r.mine || []).forEach((m) => { if (!by.has(m.segment_id)) by.set(m.segment_id, new Set()); by.get(m.segment_id).add(m.kind); });
  const items = segs.filter((s) => by.has(s.id));
  let f = 'todas'; const list = h('div', { class: 'list' });
  const draw = () => {
    const shown = items.filter((s) => f === 'todas' || by.get(s.id).has(f));
    clear(list).append(...(shown.length ? shown.map((s) => h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, `Minuto ${fmtT(s.t_ms)}`), h('span', { class: 'row', style: { gap: '6px' } }, [...by.get(s.id)].map((k) => h('span', { class: `chip ${k === 'no_entendi' ? 'danger' : k === 'examen' ? 'amber' : ''}` }, markLabel(k))))), h('p', {}, s.text))) : [h('p', { class: 'muted center', style: { padding: '24px' } }, 'No hay frases con esa marca.')]));
  };
  const chips = h('div', { class: 'row wrap mb', role: 'group', 'aria-label': 'Filtrar marcas' }, [['todas', 'Todas'], ...MARKS.map((m) => [m[0], m[2]])].map(([k, l]) => h('button', { class: 'btn ghost sm', 'aria-pressed': k === f, onclick: (e) => { f = k; chips.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b === e.currentTarget)); draw(); } }, l)));
  if (!items.length) return h('div', { class: 'empty' }, h('p', { class: 'muted center', style: { padding: '30px' } }, 'Todavía no marcaste frases. En la transcripción, toca «No entendí», «Importante» o «Para el examen» al lado de cualquier frase y aparecerán aquí con el texto completo.'));
  draw();
  return h('div', {}, h('p', { class: 'small muted mb' }, 'Tus frases marcadas, completas. Solo tú las ves; al docente le llega únicamente el conteo anónimo.'), chips, list);
}
