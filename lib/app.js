'use strict';
// Núcleo HTTP: enrutador, autenticación por cookie de sesión, protección CSRF,
// límite de cuerpo, cabeceras de seguridad y servidor de archivos estáticos.
const fs = require('node:fs');
const path = require('node:path');
const { HttpError, parseCookies, sha256, token, percentile } = require('./util');
const { get, run, audit } = require('./db');
const obs = require('./obs');
const { hub } = require('./hub');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const routes = [];
const STREAM = Symbol('stream');
const apiTimes = [];

function route(method, pattern, opts, handler) {
  if (typeof opts === 'function') { handler = opts; opts = {}; }
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:([a-z_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, pattern, opts: { auth: true, ...opts }, handler });
}

const SESSION_DAYS_SHORT = 0.5, SESSION_DAYS_LONG = 30;

function cookieFlags(req, maxAgeS) {
  const secure = (req.headers['x-forwarded-proto'] || '').includes('https') || req.socket.encrypted;
  return `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}${maxAgeS != null ? `; Max-Age=${maxAgeS}` : ''}`;
}
function startSession(req, res, userId, remember) {
  const t = token(32);
  const days = remember ? SESSION_DAYS_LONG : SESSION_DAYS_SHORT;
  const exp = Date.now() + days * 86400e3;
  run('INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)', sha256(t), userId, exp, Date.now());
  res.setHeader('Set-Cookie', `incluaula_sid=${t}; ${cookieFlags(req, Math.round(days * 86400))}`);
}
function endSession(req, res) {
  const t = parseCookies(req.headers.cookie).incluaula_sid;
  if (t) run('DELETE FROM sessions WHERE id=?', sha256(t));
  res.setHeader('Set-Cookie', `incluaula_sid=; ${cookieFlags(req, 0)}`);
}
function currentUser(req) {
  const t = parseCookies(req.headers.cookie).incluaula_sid;
  if (!t) return null;
  const s = get('SELECT * FROM sessions WHERE id=?', sha256(t));
  if (!s || s.expires_at < Date.now()) return null;
  const u = get('SELECT * FROM users WHERE id=?', s.user_id);
  if (!u || !u.active) return null;
  return u;
}

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=(), vibrate=(self)',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'El contenido enviado es demasiado grande.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!size) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'El formato de los datos no es válido.')); }
    });
    req.on('error', reject);
  });
}

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEC_HEADERS, ...headers, 'Content-Length': buf.length });
  res.end(buf);
}

async function handleApi(req, res, url) {
  const t0 = process.hrtime.bigint();
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  let match = null;
  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = r.re.exec(url.pathname);
    if (m) { match = { r, m }; break; }
  }
  if (!match) {
    const other = routes.some((r) => r.re.test(url.pathname));
    throw new HttpError(other ? 405 : 404, other ? 'Método no permitido.' : 'Recurso no encontrado.');
  }
  const { r, m } = match;
  req._route = r.pattern;
  const user = currentUser(req);
  if (r.opts.auth && !user) throw new HttpError(401, 'Inicia sesión para continuar.');
  if (r.opts.roles && !r.opts.roles.includes(user.role)) throw new HttpError(403, 'No tienes permiso para esta acción.');
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-incluaula'] !== '1') throw new HttpError(403, 'Solicitud no autorizada.');
  const params = {};
  r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
  const body = req.method === 'GET' || req.method === 'DELETE' ? {} : await readBody(req, r.opts.limit || 100 * 1024);
  const query = Object.fromEntries(url.searchParams);
  const ctx = { req, res, user, params, query, body, ip };
  const out = await r.handler(ctx);
  if (out === STREAM) return;
  if (out && out.__raw) { res.writeHead(out.status || 200, { ...SEC_HEADERS, ...out.headers, 'Content-Length': out.body.length }); res.end(out.body); }
  else send(res, 200, out === undefined ? { ok: true } : out);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  apiTimes.push(ms); if (apiTimes.length > 3000) apiTimes.shift();
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' };

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel.includes('\0')) return send(res, 400, 'Solicitud inválida', { 'Content-Type': 'text/plain' });
  let file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, 'Prohibido', { 'Content-Type': 'text/plain' });
  let st = fs.existsSync(file) ? fs.statSync(file) : null;
  if (st && st.isDirectory()) { file = path.join(file, 'index.html'); st = fs.existsSync(file) ? fs.statSync(file) : null; }
  if (!st) {
    if (path.extname(rel)) return send(res, 404, 'No encontrado', { 'Content-Type': 'text/plain' });
    file = path.join(PUBLIC_DIR, 'index.html'); st = fs.statSync(file); // SPA
  }
  const ext = path.extname(file);
  const lm = st.mtime.toUTCString();
  if (req.headers['if-modified-since'] === lm) { res.writeHead(304, SEC_HEADERS); return res.end(); }
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Last-Modified': lm, 'Cache-Control': 'no-cache', ...SEC_HEADERS, 'Content-Length': st.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

// Métricas para Prometheus. Con METRICS_TOKEN se exige «Authorization: Bearer <token>».
// En producción sin token quedan cerradas, para no exponer datos de uso sin querer.
function serveMetrics(req, res) {
  const tok = process.env.METRICS_TOKEN;
  if (!tok && process.env.NODE_ENV === 'production') return send(res, 403, 'Define METRICS_TOKEN para habilitar /metrics', { 'Content-Type': 'text/plain; charset=utf-8' });
  if (tok && req.headers.authorization !== `Bearer ${tok}`) return send(res, 401, 'No autorizado', { 'Content-Type': 'text/plain; charset=utf-8' });
  send(res, 200, obs.metricsText(hub), { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
}

function createServer() {
  const http = require('node:http');
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/metrics' && req.method === 'GET') return serveMetrics(req, res);
      if (url.pathname.startsWith('/api/')) {
        const t0 = process.hrtime.bigint();
        res.on('finish', () => { if (!url.pathname.endsWith('/stream')) obs.observeRequest(req.method, req._route || 'no_encontrada', res.statusCode, Number(process.hrtime.bigint() - t0) / 1e6); });
        await handleApi(req, res, url);
      }
      else if (req.method === 'GET' || req.method === 'HEAD') serveStatic(req, res, url);
      else send(res, 405, { error: 'Método no permitido.' });
    } catch (e) {
      if (res.headersSent) { try { res.end(); } catch {} return; }
      if (e instanceof HttpError) send(res, e.status, { error: e.message, ...(e.extra || {}) });
      else { console.error('[error]', e); send(res, 500, { error: 'Ocurrió un error interno. Intenta de nuevo.' }); }
    }
  });
}

const apiStats = () => ({ n: apiTimes.length, p50: percentile(apiTimes, 50), p95: percentile(apiTimes, 95) });

module.exports = { route, STREAM, createServer, startSession, endSession, currentUser, apiStats, audit };
