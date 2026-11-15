'use strict';
// Motor de alertas personales (RF-17 a RF-21, RN-05, RN-06, RN-11).
// Se evalúa sobre segmentos confirmados. Normaliza mayúsculas y tildes, compara por
// palabra completa (no dentro de otras palabras) y admite tolerancia fonética/ortográfica
// opcional para nombres propios que el reconocedor de voz suele transcribir mal.

const { strip, tokens } = require('./nlp');

function levenshtein(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 1) return 2;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

// Clave fonética aproximada del español: v=b, z/c(e,i)=s, qu/c=k, h muda, ll=y, etc.
function phon(w) {
  return w
    .replace(/ch/g, 'ç').replace(/ll/g, 'y').replace(/qu/g, 'k')
    .replace(/gu([ei])/g, 'g$1').replace(/g([ei])/g, 'j$1')
    .replace(/c([ei])/g, 's$1').replace(/c/g, 'k').replace(/z/g, 's')
    .replace(/v/g, 'b').replace(/w/g, 'u').replace(/x/g, 'ks').replace(/h/g, '')
    .replace(/(.)\1+/g, '$1')
    .replace(/y$/, 'i');
}

function tokenEq(t, w, fuzzy) {
  if (t === w) return true;
  if (!fuzzy || w.length < 4) return false;
  if (phon(t) === phon(w)) return true;
  // un error de una letra solo se tolera en palabras largas y con la misma inicial:
  // así «Camila» y «Camilo» (dos personas distintas) no se confunden
  return w.length >= 7 && t[0] === w[0] && levenshtein(t, w) <= 1;
}

// Devuelve la primera coincidencia de alguno de los términos dentro del texto
function matchTerms(terms, text, fuzzy) {
  const tk = tokens(text);
  for (const term of terms) {
    const parts = tokens(term).map((t) => t.n);
    if (!parts.length) continue;
    for (let i = 0; i + parts.length <= tk.length; i++) {
      let ok = true;
      for (let j = 0; j < parts.length; j++) if (!tokenEq(tk[i + j].n, parts[j], fuzzy)) { ok = false; break; }
      if (ok) {
        const first = tk[i], last = tk[i + parts.length - 1];
        return { term, start: first.i, end: last.i + last.raw.length };
      }
    }
  }
  return null;
}

function contextOf(text, start, end, radius = 90) {
  let s = Math.max(0, start - radius), e = Math.min(text.length, end + radius);
  if (s > 0) { const sp = text.indexOf(' ', s); if (sp !== -1 && sp < start) s = sp + 1; }
  if (e < text.length) { const sp = text.lastIndexOf(' ', e); if (sp > end) e = sp; }
  const pre = s > 0 ? '…' : '', post = e < text.length ? '…' : '';
  const ctx = pre + text.slice(s, e) + post;
  const off = pre.length - s;
  return { ctx, ms: start + off, me: end + off };
}

module.exports = { matchTerms, contextOf, levenshtein, phon, strip };
