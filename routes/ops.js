'use strict';
// Operación del servicio: desbloqueo de cuentas, registro de accesos, SLA, respaldos, soporte (Jira) y versiones.
const { route } = require('../lib/app');
const { all, get, run, audit, db } = require('../lib/db');
const U = require('../lib/util');
const obs = require('../lib/obs');
const backup = require('../lib/backup');
const support = require('../lib/support');
const { HISTORY, runtime } = require('../lib/versions');

const A = { roles: ['admin'] };
obs.registerGauge('incluaula_backup_last_success_timestamp_seconds', 'Momento de la última copia de seguridad guardada (0 si aún no hay)', () => {
  const st = backup.getState(); return Math.round(Math.max(st.github.last_ok || 0, st.drive.last_ok || 0) / 1000);
});

// ------------------------------------------------------------------ Cuentas bloqueadas y registro de accesos
route('POST', '/api/admin/users/:id/unlock', A, ({ user, params, ip }) => {
  const t = get("SELECT * FROM users WHERE id=? AND role!='invitado'", Number(params.id));
  if (!t) throw U.notFound('No se encontró al usuario.');
  run('UPDATE users SET failed_logins=0, locked_at=NULL, lock_reason=NULL WHERE id=?', t.id);
  U.failClear(`login:${ip}:${t.email}`);
  audit(user.id, 'admin.cuenta_desbloqueada', t.email, ip);
  return { ok: true };
});

function loginRows(query) {
  const q = `%${U.clean(query.q, 60).toLowerCase()}%`;
  const res = query.result === 'ok' ? 'AND l.ok=1' : query.result === 'fail' ? 'AND l.ok=0' : '';
  return all(`SELECT l.id, l.created_at, l.email, l.ok, l.reason, l.ip, l.agent, u.name FROM login_log l LEFT JOIN users u ON u.id=l.user_id
    WHERE (lower(l.email) LIKE ? OR l.ip LIKE ? OR lower(l.reason) LIKE ?) ${res} ORDER BY l.id DESC LIMIT ?`, q, q, q, Math.min(Number(query.limit) || 200, 5000));
}
route('GET', '/api/admin/login-log', A, ({ query }) => ({
  entries: loginRows(query),
  summary: { ok_24h: get('SELECT COUNT(*) n FROM login_log WHERE ok=1 AND created_at>?', Date.now() - 86400e3).n, fail_24h: get('SELECT COUNT(*) n FROM login_log WHERE ok=0 AND created_at>?', Date.now() - 86400e3).n, locked: get('SELECT COUNT(*) n FROM users WHERE locked_at IS NOT NULL').n },
}));
route('GET', '/api/admin/login-log.csv', A, ({ query, user, ip }) => {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = ['fecha,correo,persona,resultado,motivo,ip,navegador', ...loginRows({ ...query, limit: 5000 }).map((e) => [new Date(e.created_at).toISOString(), e.email, e.name || '', e.ok ? 'exitoso' : 'fallido', e.reason, e.ip, e.agent].map(q).join(','))];
  audit(user.id, 'admin.registro_accesos_exportado', '', ip);
  return { __raw: true, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="accesos-incluaula.csv"', 'Cache-Control': 'no-store' }, body: Buffer.from('﻿' + lines.join('\n')) };
});

// ------------------------------------------------------------------ SLA
route('GET', '/api/admin/sla', A, async () => ({
  status: await obs.checkSla(), events: obs.slaEvents(30),
  webhook: !!process.env.SLA_WEBHOOK_URL, metrics_enabled: !!process.env.METRICS_TOKEN || process.env.NODE_ENV !== 'production',
  commitment: { disponibilidad: Number(process.env.SLA_AVAILABILITY_PCT) || 99, nota: 'La disponibilidad se mide desde fuera con Prometheus (ver ops/) o con un monitor externo; desde adentro se vigilan errores, tiempo de respuesta, retraso y memoria.' },
}));

// ------------------------------------------------------------------ Respaldos
route('GET', '/api/admin/backup', A, async () => {
  const st = backup.getState(); let files = [], drive_error = null;
  if (backup.driveOn) { try { files = await backup.driveList(15); } catch (e) { drive_error = e.message; } }
  return { enabled: backup.enabled, ...st, files, drive_error };
});
route('POST', '/api/admin/backup/run', A, async ({ user, ip }) => {
  if (!backup.enabled) throw U.bad('El respaldo no está configurado. Define las variables BACKUP_* o GDRIVE_* en el servidor.');
  const did = await backup.backupNow(db, { force: true });
  audit(user.id, 'admin.respaldo_manual', did ? 'guardado' : 'sin cambios o con error', ip);
  return { saved: did, state: backup.getState() };
});

// ------------------------------------------------------------------ Soporte (Jira)
// El enlace al portal de Jira es solo para el administrador; los demás no tienen acceso a Jira.
route('GET', '/api/support/config', ({ user }) => ({ portal_url: user.role === 'admin' ? support.portalUrl() : '', jira: support.jiraEnabled() }));
route('POST', '/api/support', { limit: 20 * 1024 }, async ({ user, body, ip }) => {
  const rl = U.hit(`support:${user.id}`, 5, 3600e3);
  if (!rl.ok) throw new U.HttpError(429, 'Enviaste varias solicitudes seguidas. Intenta de nuevo en un rato.');
  const subject = U.str(body.subject, 'El asunto', 5, 120), detail = U.str(body.detail, 'La descripción', 10, 2000);
  const kind = U.oneOf(body.kind || 'incidente', ['incidente', 'consulta', 'mejora'], 'El tipo');
  const id = Number(run('INSERT INTO support_tickets(user_id,kind,subject,detail,created_at) VALUES(?,?,?,?,?)', user.id, kind, subject, detail, Date.now()).lastInsertRowid);
  let jira = null, error = null;
  if (support.jiraEnabled()) {
    try { jira = await support.createIssue({ subject, detail, kind, who: `${user.name} (${user.email || 'sin correo'}, ${user.role})` }); run("UPDATE support_tickets SET jira_key=?, jira_url=?, status='enviado a Jira' WHERE id=?", jira.key, jira.url, id); }
    catch (e) { error = e.message; run("UPDATE support_tickets SET status='registrado, pendiente de Jira' WHERE id=?", id); console.error('[soporte]', e.message); }
  }
  audit(user.id, 'soporte.solicitud', `#${id} ${kind}${jira ? ' → ' + jira.key : ''}`, ip);
  return { ticket: get('SELECT id,kind,subject,status,jira_key,jira_url,created_at FROM support_tickets WHERE id=?', id), jira_error: error ? 'No se pudo crear la incidencia en Jira; quedó registrada y el equipo la revisará.' : null };
});
route('GET', '/api/support/mine', ({ user }) => ({ tickets: all('SELECT id,kind,subject,status,jira_key,jira_url,created_at FROM support_tickets WHERE user_id=? ORDER BY id DESC LIMIT 30', user.id).map((t) => (user.role === 'admin' ? t : { ...t, jira_url: null })) }));
route('GET', '/api/admin/support', A, () => ({ tickets: all('SELECT t.id,t.kind,t.subject,t.detail,t.status,t.jira_key,t.jira_url,t.created_at,u.name,u.email FROM support_tickets t LEFT JOIN users u ON u.id=t.user_id ORDER BY t.id DESC LIMIT 100') }));

// ------------------------------------------------------------------ Versiones (visible sin iniciar sesión)
route('GET', '/api/versions', { auth: false }, () => ({ current: runtime(), history: HISTORY }));
