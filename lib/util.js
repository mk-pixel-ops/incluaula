'use strict';
const crypto = require('node:crypto');

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const bad = (m, extra) => new HttpError(400, m, extra);
const forbidden = (m = 'No tienes permiso para esta acción.') => new HttpError(403, m);
const notFound = (m = 'No encontrado.') => new HttpError(404, m);

// Limpia texto de entrada: quita caracteres de control (deja saltos de línea) y recorta
function clean(s, max = 1000) {
  return String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
}
function str(v, label, min, max) {
  const s = clean(v, max + 1);
  if (s.length < min) throw bad(`${label} es obligatorio${min > 1 ? ` (mínimo ${min} caracteres)` : ''}.`);
  if (s.length > max) throw bad(`${label} supera el máximo de ${max} caracteres.`);
  return s;
}
function oneOf(v, list, label) {
  if (!list.includes(v)) throw bad(`${label} no es válido.`);
  return v;
}
function int(v, label, min, max) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${label} no es válido.`);
  return n;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const token = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

function scrypt(pw, salt) {
  return new Promise((res, rej) => crypto.scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? rej(e) : res(k))));
}
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
function hashPasswordSync(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
async function verifyPassword(pw, stored) {
  if (!stored || !stored.startsWith('scrypt$')) return false;
  const [, s, k] = stored.split('$');
  const key = await scrypt(pw, Buffer.from(s, 'base64'));
  const expected = Buffer.from(k, 'base64');
  return expected.length === key.length && crypto.timingSafeEqual(expected, key);
}
function checkPasswordPolicy(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw bad('La contraseña debe tener al menos 8 caracteres.');
  if (pw.length > 100) throw bad('La contraseña es demasiado larga.');
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw bad('La contraseña debe combinar letras y números.');
}

function parseCookies(h) {
  const out = {};
  (h || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

// Límite de tasa en memoria (ventana deslizante simple)
const buckets = new Map();
function hit(key, max, windowMs) {
  const now = Date.now();
  const arr = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { buckets.set(key, arr); return { ok: false, retryMs: windowMs - (now - arr[0]) }; }
  arr.push(now); buckets.set(key, arr);
  return { ok: true };
}
setInterval(() => { const now = Date.now(); for (const [k, v] of buckets) if (!v.length || now - v[v.length - 1] > 3600e3) buckets.delete(k); }, 600e3).unref();

// Contador de fallos por clave (para bloqueo temporal de inicio de sesión)
const fails = new Map();
const failCount = (key, windowMs) => { const now = Date.now(); const a = (fails.get(key) || []).filter((t) => now - t < windowMs); fails.set(key, a); return { n: a.length, retryMs: a.length ? windowMs - (now - a[0]) : 0 }; };
const failRecord = (key) => { const a = fails.get(key) || []; a.push(Date.now()); fails.set(key, a); };
const failClear = (key) => fails.delete(key);

function percentile(arr, p) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1);
  return s[Math.max(0, i)];
}

module.exports = { HttpError, bad, forbidden, notFound, clean, str, oneOf, int, sha256, token, hashPassword, hashPasswordSync, verifyPassword, checkPasswordPolicy, parseCookies, hit, failCount, failRecord, failClear, percentile };
