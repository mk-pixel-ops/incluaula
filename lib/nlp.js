'use strict';
// Procesamiento de lenguaje natural ligero, sin servicios externos.
// - Palabras clave (frecuencia + bigramas + vocabulario del curso)
// - Ideas principales (extractivas, con referencia al segmento de origen)
// - Preguntas de repaso tipo cloze generadas desde los momentos de confusión

const STOP = new Set(`a al algo algun alguna algunas alguno algunos ante antes aqui asi aun aunque bien cada casi como con contra cual cuales cuando cuanto de del desde donde dos e el ella ellas ello ellos en entre era eran es esa esas ese eso esos esta estaba estan estar este esto estos fue fueron ha haber habia hace hacen hacer hacia han hasta hay la las le les lo los mas me mi mis mucho muy ni no nos nosotros nuestra nuestro o os otra otras otro otros para pero poco por porque pues que quien quienes se sea segun ser si sido sin sobre solo son su sus tambien tan tanto te tenemos tiene tienen todo todos tras tu tus un una unas uno unos usted va vamos van varios vez voy y ya yo
hoy ahora entonces bueno buenas buenos noches dias tarde clase clases vamos veamos miren recuerden recuerda presten atencion ejemplo ejemplos tema decir dice digamos puede pueden podemos puedes debe deben deberia puedo ver vemos parte forma manera cosa cosas tipo tipos mismo misma siempre nunca despues luego primero segundo ademas importante importantes muy tan sino tenga tengan tener haga hagan hizo seria sera serian estamos estoy esta estan esten fue sido siendo cual cuyo`.split(/\s+/));

const strip = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const TOKEN_RE = /[\p{L}\p{N}]+/gu;

function tokens(text) {
  const out = [];
  let m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(text))) out.push({ raw: m[0], n: strip(m[0]), i: m.index });
  return out;
}

// Raíz muy simple para agrupar singular/plural y algunas variantes comunes
function stem(w) {
  if (w.length > 5 && w.endsWith('es')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('s')) return w.slice(0, -1);
  return w;
}

function keywords(segments, vocab = '', limit = 10) {
  const vocabSet = new Set(String(vocab).split(/[\n,;]+/).map((v) => strip(v.trim())).filter(Boolean));
  const uni = new Map();
  const bi = new Map();
  const forms = new Map();
  for (const seg of segments) {
    const tk = tokens(seg.text);
    let prev = null;
    for (const t of tk) {
      const isStop = STOP.has(t.n) || t.n.length < 4 || /^\d+$/.test(t.n);
      if (isStop) { prev = null; continue; }
      const k = stem(t.n);
      uni.set(k, (uni.get(k) || 0) + 1);
      const f = forms.get(k) || new Map();
      f.set(t.raw.toLowerCase(), (f.get(t.raw.toLowerCase()) || 0) + 1);
      forms.set(k, f);
      if (prev) {
        const b = `${prev} ${k}`;
        bi.set(b, (bi.get(b) || 0) + 1);
      }
      prev = k;
    }
  }
  const pretty = (k) => {
    const f = forms.get(k);
    return f ? [...f.entries()].sort((a, b) => b[1] - a[1])[0][0] : k;
  };
  const cand = [];
  for (const [k, c] of uni) {
    let score = c * (1 + Math.min(k.length, 12) / 24);
    if (vocabSet.has(k) || vocabSet.has(k + 's')) score *= 2.2;
    if (c >= 2 || vocabSet.has(k)) cand.push({ key: k, term: pretty(k), count: c, score });
  }
  for (const [b, c] of bi) {
    if (c >= 2) {
      const [a, d] = b.split(' ');
      cand.push({ key: b, term: `${pretty(a)} ${pretty(d)}`, count: c, score: c * 2.4 });
    }
  }
  cand.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const c of cand) {
    // evita repetir una palabra que ya está dentro de un bigrama elegido
    if (picked.some((p) => p.key.includes(c.key) || c.key.includes(p.key))) continue;
    picked.push(c);
    if (picked.length >= limit) break;
  }
  return picked.map(({ term, count, key }) => ({ term, count, key }));
}

function ideas(segments, kws, max) {
  const usable = segments.filter((s) => tokens(s.text).length >= 7);
  if (!usable.length) return [];
  const weights = new Map();
  kws.forEach((k, i) => k.key.split(' ').forEach((w) => weights.set(w, Math.max(weights.get(w) || 0, kws.length - i))));
  const scored = usable.map((s) => {
    const tk = tokens(s.text);
    let sc = 0;
    for (const t of tk) sc += weights.get(stem(t.n)) || 0;
    // bonus por marcadores de definición o énfasis
    if (/\b(es|son|consiste|significa|se define|permite|sirve)\b/i.test(s.text)) sc *= 1.25;
    if (/\b(recuerd|import|examen|clave|principal|fundamental)/i.test(strip(s.text))) sc *= 1.2;
    return { s, score: sc / Math.sqrt(tk.length) };
  });
  const k = max || Math.max(3, Math.min(8, Math.ceil(usable.length / 6)));
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .sort((a, b) => a.s.seq - b.s.seq)
    .map(({ s, score }) => ({ segment_id: s.id, seq: s.seq, text: s.text.length > 220 ? s.text.slice(0, 217) + '…' : s.text, score: Math.round(score * 10) / 10 }));
}

function seeded(seed) {
  let a = seed >>> 0 || 1;
  return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; };
}

// Pregunta de repaso: oculta una palabra clave del fragmento y ofrece 4 opciones
function cloze(segment, kws) {
  const tk = tokens(segment.text);
  const inSeg = kws
    .map((k) => ({ k, t: tk.find((t) => k.key.split(' ').length === 1 && stem(t.n) === k.key) }))
    .filter((x) => x.t);
  if (!inSeg.length) return null;
  const target = inSeg[0];
  const others = kws.filter((k) => k !== target.k && !k.term.includes(' ') && k.key !== target.k.key).map((k) => k.term);
  if (others.length < 3) return null;
  const rnd = seeded(segment.id * 7919);
  const distract = [...others].sort(() => rnd() - 0.5).slice(0, 3);
  const answer = target.t.raw.toLowerCase();
  const options = [...distract, answer].sort(() => rnd() - 0.5);
  const text = segment.text.slice(0, target.t.i) + '_____' + segment.text.slice(target.t.i + target.t.raw.length);
  return { segment_id: segment.id, text, options, answer: options.indexOf(answer) };
}

module.exports = { keywords, ideas, cloze, tokens, strip, stem, STOP };
