'use strict';
// Ingreso con Google y Microsoft (OAuth 2.0 / OpenID Connect, código de autorización + PKCE). Sin librerías.
// Solo se activa si existen las variables de entorno con las credenciales (todo gratuito).
const crypto = require('node:crypto');
const { route, startSession, STREAM } = require('../lib/app');
const { get, run, audit, setting } = require('../lib/db');
const U = require('../lib/util');

const PROVIDERS = {
  google: {
    label: 'Google', id: () => process.env.GOOGLE_CLIENT_ID, secret: () => process.env.GOOGLE_CLIENT_SECRET,
    auth: process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth', token: process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token', // las variables *_URL solo sirven para las pruebas automáticas
    issuers: ['https://accounts.google.com', 'accounts.google.com'], scope: 'openid email profile',
  },
  microsoft: {
    label: 'Microsoft', id: () => process.env.MS_CLIENT_ID, secret: () => process.env.MS_CLIENT_SECRET,
    tenant: () => process.env.MS_TENANT || 'common',
    auth() { return `https://login.microsoftonline.com/${this.tenant()}/oauth2/v2.0/authorize`; },
    token() { return `https://login.microsoftonline.com/${this.tenant()}/oauth2/v2.0/token`; },
    scope: 'openid email profile',
  },
};
const configured = (k) => !!(PROVIDERS[k].id() && PROVIDERS[k].secret());
const status = () => ({ google: configured('google'), microsoft: configured('microsoft') });
const b64u = (b) => Buffer.from(b).toString('base64url');
const allowedDomains = () => (process.env.OAUTH_ALLOWED_DOMAINS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  const proto = (req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http')).split(',')[0];
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
}
const redirectUri = (req, k) => `${baseUrl(req)}/api/auth/oauth/${k}/callback`;
const back = (res, msg) => { res.writeHead(302, { Location: msg ? `/#/ingresar?oauth_error=${encodeURIComponent(msg)}` : '/#/inicio', 'Cache-Control': 'no-store' }); res.end(); return STREAM; };
const cookieOpts = (req, age) => `Path=/api/auth/oauth; HttpOnly; SameSite=Lax; Max-Age=${age}${(req.headers['x-forwarded-proto'] || '').includes('https') || req.socket.encrypted ? '; Secure' : ''}`;

function provider(params) {
  const k = params.provider; const p = PROVIDERS[k];
  if (!p) throw U.notFound();
  return [k, p];
}
const urlOf = (p, key) => (typeof p[key] === 'function' ? p[key]() : p[key]);

route('GET', '/api/auth/oauth/:provider/start', { auth: false, raw: true }, ({ req, res, params, ip }) => {
  const [k, p] = provider(params);
  const rl = U.hit(`oauth:${ip}`, 30, 10 * 60e3);
  if (!rl.ok) return back(res, 'Demasiados intentos. Espera unos minutos.');
  if (!configured(k)) return back(res, `El ingreso con ${p.label} todavía no está configurado en este servidor.`);
  const state = crypto.randomBytes(24).toString('base64url'), verifier = crypto.randomBytes(48).toString('base64url'), nonce = crypto.randomBytes(16).toString('base64url');
  const q = new URLSearchParams({
    client_id: p.id(), response_type: 'code', redirect_uri: redirectUri(req, k), scope: p.scope, state, nonce,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'select_account',
  });
  res.writeHead(302, { Location: `${urlOf(p, 'auth')}?${q}`, 'Set-Cookie': `incluaula_oauth=${state}.${verifier}.${nonce}; ${cookieOpts(req, 600)}`, 'Cache-Control': 'no-store' });
  res.end(); return STREAM;
});

route('GET', '/api/auth/oauth/:provider/callback', { auth: false, raw: true }, async ({ req, res, params, query, ip }) => {
  const [k, p] = provider(params);
  res.setHeader('Set-Cookie', `incluaula_oauth=; ${cookieOpts(req, 0)}`);
  try {
    if (!configured(k)) throw U.bad(`El ingreso con ${p.label} no está configurado.`);
    if (query.error) throw U.bad(query.error === 'access_denied' ? 'Cancelaste el ingreso.' : 'El proveedor rechazó el ingreso.');
    const [state, verifier, nonce] = String(U.parseCookies(req.headers.cookie).incluaula_oauth || '').split('.');
    const given = Buffer.from(String(query.state || '')), exp = Buffer.from(state || '');
    if (!state || given.length !== exp.length || !crypto.timingSafeEqual(given, exp)) throw U.bad('La sesión de ingreso expiró o no es válida. Inténtalo otra vez.');
    if (!query.code) throw U.bad('Respuesta incompleta del proveedor.');
    const r = await fetch(urlOf(p, 'token'), {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: String(query.code), redirect_uri: redirectUri(req, k), client_id: p.id(), client_secret: p.secret(), code_verifier: verifier }),
      signal: AbortSignal.timeout(10000),
    });
    const tok = await r.json().catch(() => ({}));
    if (!r.ok || !tok.id_token) throw U.bad(`${p.label} no confirmó tu identidad.`);
    // El id_token llega directamente del proveedor por TLS (OIDC 3.1.3.7): se validan sus campos.
    const claims = JSON.parse(Buffer.from(tok.id_token.split('.')[1], 'base64url').toString('utf8'));
    if (claims.aud !== p.id()) throw U.bad('Respuesta no destinada a esta aplicación.');
    if (claims.nonce !== nonce) throw U.bad('Verificación de seguridad fallida.');
    if (!claims.exp || claims.exp * 1000 < Date.now()) throw U.bad('La respuesta del proveedor expiró.');
    if (k === 'google' && !p.issuers.includes(claims.iss)) throw U.bad('Emisor no reconocido.');
    if (k === 'microsoft' && !/^https:\/\/login\.microsoftonline\.com\//.test(claims.iss || '')) throw U.bad('Emisor no reconocido.');
    const email = String(claims.email || (k === 'microsoft' ? claims.preferred_username : '') || '').toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw U.bad(`${p.label} no entregó un correo válido.`);
    if (k === 'google' && claims.email_verified !== true && claims.email_verified !== 'true') throw U.bad('Tu correo de Google no está verificado.');
    const domains = allowedDomains();
    if (domains.length && !domains.includes(email.split('@')[1])) throw U.bad(`Solo se permiten cuentas de: ${domains.join(', ')}.`);

    let u = get('SELECT * FROM users WHERE lower(email)=?', email);
    if (u) {
      if (!u.active) throw U.forbidden('Tu cuenta está desactivada. Comunícate con el administrador.');
      // Docentes y administradores solo entran por un proveedor cuyo correo sea confiable.
      const trusted = k === 'google' || (k === 'microsoft' && process.env.MS_TENANT && process.env.MS_TENANT !== 'common' && process.env.MS_TENANT !== 'consumers' && process.env.MS_TENANT !== 'organizations');
      if (u.role !== 'estudiante' && !trusted) throw U.forbidden('Las cuentas de docente y administrador entran con su contraseña o con Google.');
    } else {
      if (setting('allow_signup') !== '1') throw U.forbidden('El registro está cerrado. Pide tu cuenta al administrador.');
      const name = U.clean(claims.name || email.split('@')[0], 80) || email.split('@')[0];
      const id = Number(run('INSERT INTO users(name,email,pass_hash,role,created_at,last_login) VALUES(?,?,?,?,?,?)', name, email, null, 'estudiante', Date.now(), Date.now()).lastInsertRowid);
      u = get('SELECT * FROM users WHERE id=?', id);
      audit(id, 'auth.registro', `${email} (con ${p.label})`, ip);
    }
    run('UPDATE users SET last_login=? WHERE id=?', Date.now(), u.id);
    const cookie = res.getHeader('Set-Cookie'); startSession(req, res, u.id, false);
    res.setHeader('Set-Cookie', [].concat(cookie, res.getHeader('Set-Cookie')));
    audit(u.id, 'auth.login', `con ${p.label}`, ip);
    return back(res, null);
  } catch (e) {
    return back(res, e.message || 'No se pudo completar el ingreso.');
  }
});

module.exports = { status };
