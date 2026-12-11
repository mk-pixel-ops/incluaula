'use strict';
const { route, startSession, endSession } = require('../lib/app');
const { all, get, run, audit, settings, setting } = require('../lib/db');
const U = require('../lib/util');
const { publicUser, classByCode } = require('../lib/ctx');
const { hub } = require('../lib/hub');
const obs = require('../lib/obs');

const publicSettings = () => {
  const s = settings();
  return { institution: s.institution, allow_signup: s.allow_signup === '1', demo_accounts: s.demo_accounts === '1', guest_default: s.guest_default, oauth: require('./oauth').status() };
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PREF_KEYS = {
  fontSize: (v) => U.int(v, 'Tamaño de texto', 14, 36),
  contrast: (v) => U.oneOf(v, ['normal', 'alto'], 'Contraste'),
  theme: (v) => U.oneOf(v, ['claro', 'oscuro', 'sistema'], 'Tema'),
  density: (v) => U.oneOf(v, ['compacta', 'normal', 'amplia'], 'Densidad'),
  autoscroll: (v) => !!v, focus: (v) => !!v, vibrate: (v) => !!v, reduceMotion: (v) => !!v, dyslexia: (v) => !!v,
};

route('GET', '/api/auth/me', { auth: false }, ({ user }) => ({ user: publicUser(user), settings: publicSettings() }));

// Registro de cada intento de ingreso (lo pidió el docente): quién, cuándo, desde dónde y con qué resultado.
const MAX_FAILS = 3, ADMIN_LOCK_MS = 15 * 60e3;
function logLogin(req, u, email, ok, reason, ip) {
  run('INSERT INTO login_log(user_id,email,ok,reason,ip,agent,created_at) VALUES(?,?,?,?,?,?,?)', u ? u.id : null, email, ok ? 1 : 0, reason, ip, String(req.headers['user-agent'] || '').slice(0, 200), Date.now());
  obs.loginResult(ok ? 'ok' : reason);
}
// Bloqueo a los 3 intentos fallidos: la cuenta queda bloqueada hasta que el administrador la desbloquee.
// Para no dejar fuera de servicio a todo el sistema, las cuentas de administrador se bloquean solo 15 minutos.
const isLocked = (u) => u.locked_at && (u.role !== 'admin' || Date.now() - u.locked_at < ADMIN_LOCK_MS);

route('POST', '/api/auth/login', { auth: false }, async ({ req, res, body, ip }) => {
  const email = U.clean(body.email, 120).toLowerCase();
  const password = String(body.password || '');
  if (!email || !password) throw U.bad('Escribe tu correo y tu contraseña.');
  const lockKey = `login:${ip}:${email}`;
  const fc = U.failCount(lockKey, 15 * 60e3);
  if (fc.n >= 6) { logLogin(req, null, email, false, 'limite_ip', ip); throw new U.HttpError(429, `Demasiados intentos fallidos. Espera ${Math.ceil(fc.retryMs / 60e3)} min e intenta de nuevo.`); }
  const u = get('SELECT * FROM users WHERE email=?', email);
  if (u && isLocked(u)) {
    logLogin(req, u, email, false, 'cuenta_bloqueada', ip);
    throw new U.HttpError(423, u.role === 'admin' ? 'Cuenta bloqueada por intentos fallidos. Espera 15 minutos.' : 'Tu cuenta está bloqueada por intentos fallidos. Pide al administrador que la desbloquee.');
  }
  const ok = u ? await U.verifyPassword(password, u.pass_hash) : await U.verifyPassword(password, 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAA');
  if (!u || !ok) {
    U.failRecord(lockKey); audit(u?.id, 'auth.login_fallido', email, ip);
    if (u) {
      // si el bloqueo de un administrador ya venció, el conteo empieza de nuevo
      const prev = u.locked_at && !isLocked(u) ? 0 : u.failed_logins;
      const n = prev + 1;
      if (n >= MAX_FAILS) {
        run('UPDATE users SET failed_logins=?, locked_at=?, lock_reason=? WHERE id=?', n, Date.now(), `${MAX_FAILS} intentos fallidos`, u.id);
        run('DELETE FROM sessions WHERE user_id=?', u.id);
        audit(u.id, 'auth.cuenta_bloqueada', `${email}: ${n} intentos fallidos`, ip);
        logLogin(req, u, email, false, 'bloqueada_ahora', ip);
        throw new U.HttpError(423, u.role === 'admin' ? 'Cuenta bloqueada por 3 intentos fallidos. Espera 15 minutos.' : 'Tu cuenta se bloqueó por 3 intentos fallidos. Pide al administrador que la desbloquee.');
      }
      run('UPDATE users SET failed_logins=?, locked_at=NULL, lock_reason=NULL WHERE id=?', n, u.id);
      logLogin(req, u, email, false, 'clave_incorrecta', ip);
      throw new U.HttpError(401, 'El correo o la contraseña no son correctos.');
    }
    logLogin(req, null, email, false, 'usuario_desconocido', ip);
    throw new U.HttpError(401, 'El correo o la contraseña no son correctos.');
  }
  if (!u.active) { logLogin(req, u, email, false, 'cuenta_desactivada', ip); throw new U.HttpError(403, 'Tu cuenta está desactivada. Comunícate con el administrador.'); }
  U.failClear(lockKey);
  run('UPDATE users SET last_login=?, failed_logins=0, locked_at=NULL, lock_reason=NULL WHERE id=?', Date.now(), u.id);
  startSession(req, res, u.id, !!body.remember);
  audit(u.id, 'auth.login', '', ip);
  logLogin(req, u, email, true, 'ok', ip);
  return { user: publicUser(u) };
});

route('POST', '/api/auth/register', { auth: false }, async ({ req, res, body, ip }) => {
  if (setting('allow_signup') !== '1') throw U.forbidden('El registro está cerrado. Pide tu cuenta al administrador.');
  const rl = U.hit(`reg:${ip}`, 8, 3600e3);
  if (!rl.ok) throw new U.HttpError(429, 'Demasiados registros desde este equipo. Intenta más tarde.');
  const name = U.str(body.name, 'El nombre', 3, 80);
  const email = U.str(body.email, 'El correo', 5, 120).toLowerCase();
  if (!EMAIL_RE.test(email)) throw U.bad('Escribe un correo válido.');
  U.checkPasswordPolicy(body.password);
  if (get('SELECT 1 x FROM users WHERE email=?', email)) throw U.bad('Ya existe una cuenta con ese correo.');
  const hash = await U.hashPassword(body.password);
  const id = Number(run('INSERT INTO users(name,email,pass_hash,role,created_at,last_login) VALUES(?,?,?,?,?,?)', name, email, hash, 'estudiante', Date.now(), Date.now()).lastInsertRowid);
  startSession(req, res, id, false);
  audit(id, 'auth.registro', email, ip);
  return { user: publicUser(get('SELECT * FROM users WHERE id=?', id)) };
});

// Ingreso de invitado con código de clase (RF-06, RF-07)
route('POST', '/api/auth/guest', { auth: false }, ({ req, res, body, ip }) => {
  const rl = U.hit(`guest:${ip}`, 12, 10 * 60e3);
  if (!rl.ok) throw new U.HttpError(429, 'Demasiados intentos. Espera unos minutos.');
  const name = U.str(body.name, 'Tu nombre', 2, 40);
  const cls = classByCode(body.code);
  if (!cls) throw U.notFound('No encontramos una clase con ese código.');
  if (cls.guests === 'cerrado') throw U.forbidden('Esta clase solo admite personas con cuenta.');
  if (!['programada', 'en_espera', 'en_vivo', 'pausada'].includes(cls.status)) throw U.bad('Esta clase no está abierta en este momento.');
  const uid = Number(run("INSERT INTO users(name,role,created_at,last_login) VALUES(?,?,?,?)", name, 'invitado', Date.now(), Date.now()).lastInsertRowid);
  const status = cls.guests === 'abierto' ? 'admitted' : 'waiting';
  run('INSERT INTO participants(class_id,user_id,status,joined_at) VALUES(?,?,?,?)', cls.id, uid, status, Date.now());
  startSession(req, res, uid, false);
  audit(uid, 'auth.invitado', `clase ${cls.id}`, ip);
  hub.emit(cls.id, 'participants', { changed: true }, 'teacher');
  return { user: publicUser(get('SELECT * FROM users WHERE id=?', uid)), class_id: cls.id, status };
});

route('POST', '/api/auth/logout', ({ req, res, user }) => { endSession(req, res); audit(user.id, 'auth.logout'); return { ok: true }; });

// Recuperación: la respuesta es idéntica exista o no la cuenta (RF-03)
route('POST', '/api/auth/forgot', { auth: false }, ({ body, ip }) => {
  const rl = U.hit(`forgot:${ip}`, 5, 15 * 60e3);
  if (!rl.ok) throw new U.HttpError(429, 'Demasiadas solicitudes. Intenta en unos minutos.');
  const email = U.clean(body.email, 120).toLowerCase();
  const u = email ? get("SELECT * FROM users WHERE email=? AND active=1 AND role!='invitado'", email) : null;
  if (u) audit(u.id, 'auth.recuperacion_solicitada', email, ip);
  return { ok: true, message: 'Si el correo está registrado, la institución te enviará un enlace para restablecer tu contraseña.' };
});

route('POST', '/api/auth/reset', { auth: false }, async ({ body, ip }) => {
  const t = String(body.token || '');
  U.checkPasswordPolicy(body.password);
  const r = get('SELECT * FROM reset_tokens WHERE id=?', U.sha256(t));
  if (!r || r.used || r.expires_at < Date.now()) throw U.bad('El enlace no es válido o ya venció. Pide uno nuevo.');
  const hash = await U.hashPassword(body.password);
  run('UPDATE users SET pass_hash=?, failed_logins=0, locked_at=NULL, lock_reason=NULL WHERE id=?', hash, r.user_id);
  run('UPDATE reset_tokens SET used=1 WHERE id=?', r.id);
  run('DELETE FROM sessions WHERE user_id=?', r.user_id);
  audit(r.user_id, 'auth.contrasena_restablecida', '', ip);
  return { ok: true };
});

route('PATCH', '/api/me', ({ user, body }) => {
  if (body.name !== undefined) run('UPDATE users SET name=? WHERE id=?', U.str(body.name, 'El nombre', 2, 80), user.id);
  if (body.alias !== undefined) run('UPDATE users SET alias=? WHERE id=?', U.clean(body.alias, 40) || null, user.id);
  if (body.prefs && typeof body.prefs === 'object') {
    const cur = JSON.parse(user.prefs || '{}');
    for (const [k, v] of Object.entries(body.prefs)) if (PREF_KEYS[k]) cur[k] = PREF_KEYS[k](v);
    run('UPDATE users SET prefs=? WHERE id=?', JSON.stringify(cur), user.id);
  }
  return { user: publicUser(get('SELECT * FROM users WHERE id=?', user.id)) };
});

route('POST', '/api/me/password', async ({ user, body, ip }) => {
  if (!user.pass_hash) throw U.bad('Las cuentas de invitado no tienen contraseña.');
  if (!(await U.verifyPassword(String(body.current || ''), user.pass_hash))) throw U.bad('La contraseña actual no es correcta.');
  U.checkPasswordPolicy(body.next);
  run('UPDATE users SET pass_hash=? WHERE id=?', await U.hashPassword(body.next), user.id);
  audit(user.id, 'auth.contrasena_cambiada', '', ip);
  return { ok: true };
});

// Privacidad: la persona puede borrar sus notas, marcadores y alertas (RF-35, RF-39)
route('DELETE', '/api/me/data', ({ user }) => {
  const n = run('DELETE FROM notes WHERE user_id=?', user.id).changes;
  const a = run('DELETE FROM alerts WHERE user_id=?', user.id).changes;
  audit(user.id, 'privacidad.borrado_personal', `notas ${n}, alertas ${a}`);
  return { notes: n, alerts: a };
});
